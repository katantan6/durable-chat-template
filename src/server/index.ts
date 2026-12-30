import {
	type Connection,
	type ConnectionContext,
	Server,
	type WSMessage,
	routePartykitRequest,
} from "partyserver";

import type { ChatMessage } from "../shared";

interface AppEnv extends Env {
	DB: D1Database;
}

interface RichChatMessage extends ChatMessage {
	timestamp?: string;
	expiresAt?: number;
	readBy?: string[];
}

async function hashText(text: string, salt: string): Promise<string> {
	const encoder = new TextEncoder();
	const data = encoder.encode(text + salt);
	const hashBuffer = await crypto.subtle.digest("SHA-256", data);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function extractUserIdFromLabel(label: string): string {
	const match = label.match(/\(@([a-zA-Z0-9_-]+)\)$/);
	return match ? match[1] : "";
}

function calcRequiredVotes(onlineCount: number): number {
	if (onlineCount <= 7) return 0;
	if (onlineCount === 8) return 4;
	if (onlineCount === 9) return 5;
	if (onlineCount === 10) return 6;
	return Math.floor(onlineCount / 2) + 1;
}

export class Chat extends Server<AppEnv> {
	static options = { hibernate: true };

	messages = [] as RichChatMessage[];
	ipMap = new Map<string, string>();
	connUserMap = new Map<string, string>();

	broadcastMessage(message: unknown, exclude?: string[]) {
		this.broadcast(JSON.stringify(message), exclude);
	}

	getOnlineUniqueCount(): number {
		const uniqueUsers = new Set<string>();
		let anonCount = 0;
		for (const uid of this.connUserMap.values()) {
			if (uid) uniqueUsers.add(uid);
			else anonCount++;
		}
		return Math.max(1, uniqueUsers.size + anonCount);
	}

	getRoomTitle(): string {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
		);
		const row = this.ctx.storage.sql
			.exec(`SELECT val FROM room_meta WHERE key = 'room_title'`)
			.toArray()[0] as { val?: string } | undefined;
		return row?.val || "";
	}

	saveRoomTitle(title: string) {
		this.ctx.storage.sql.exec(
			`INSERT INTO room_meta (key, val) VALUES ('room_title', ?) ON CONFLICT (key) DO UPDATE SET val = ?`,
			title,
			title,
		);
	}

	broadcastRoomState() {
		const onlineCount = this.getOnlineUniqueCount();
		const requiredVotes = calcRequiredVotes(onlineCount);
		const creatorId = this.getCreatorId();
		const moderators = this.getModerators();
		const roomTitle = this.getRoomTitle();
		this.broadcastMessage({
			type: "room_state",
			onlineCount,
			requiredVotes,
			creatorId,
			moderators,
			roomTitle,
		});
	}

	getCreatorId(): string {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
		);
		const row = this.ctx.storage.sql
			.exec(`SELECT val FROM room_meta WHERE key = 'creator_id'`)
			.toArray()[0] as { val?: string } | undefined;
		return row?.val || "";
	}

	getModerators(): string[] {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
		);
		const row = this.ctx.storage.sql
			.exec(`SELECT val FROM room_meta WHERE key = 'moderators'`)
			.toArray()[0] as { val?: string } | undefined;
		if (!row?.val) return [];
		try {
			const arr = JSON.parse(row.val);
			return Array.isArray(arr) ? arr : [];
		} catch {
			return [];
		}
	}

	saveModerators(mods: string[]) {
		const unique = Array.from(new Set(mods.filter(Boolean)));
		this.ctx.storage.sql.exec(
			`INSERT INTO room_meta (key, val) VALUES ('moderators', ?) ON CONFLICT (key) DO UPDATE SET val = ?`,
			JSON.stringify(unique),
			JSON.stringify(unique),
		);
	}

	async ensureBanTables() {
		if (!this.env.DB) return;
		await this.env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS user_bans (
				target_id TEXT PRIMARY KEY,
				ban_count INTEGER DEFAULT 0,
				banned_until INTEGER DEFAULT 0,
				ip_hash TEXT DEFAULT ''
			)`,
		).run();
		await this.env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS banned_ips (
				ip_hash TEXT PRIMARY KEY,
				banned_at INTEGER
			)`,
		).run();
		await this.env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS ban_votes (
				room_id TEXT,
				target_id TEXT,
				voter_id TEXT,
				PRIMARY KEY (room_id, target_id, voter_id)
			)`,
		).run();
	}

	async checkBanStatus(userId: string, ipHash: string): Promise<{ banned: boolean; reason: string; until: number }> {
		if (userId === "katantan") return { banned: false, reason: "", until: 0 };
		try {
			await this.ensureBanTables();
			const now = Date.now();

			if (ipHash) {
				const ipBan = await this.env.DB.prepare(
					`SELECT ip_hash FROM banned_ips WHERE ip_hash = ?`,
				)
					.bind(ipHash)
					.first<{ ip_hash: string }>();
				if (ipBan) {
					return {
						banned: true,
						reason: "4回目のBAN規定に達したため、このネットワークは永久IP BANされています。",
						until: -1,
					};
				}
			}

			if (userId) {
				const uBan = await this.env.DB.prepare(
					`SELECT ban_count, banned_until FROM user_bans WHERE target_id = ?`,
				)
					.bind(userId)
					.first<{ ban_count: number; banned_until: number }>();

				if (uBan) {
					if (uBan.ban_count >= 4 || uBan.banned_until === -1) {
						return {
							banned: true,
							reason: "4回目のBAN規定に達したため、アカウントおよびIPが永久停止されています。",
							until: -1,
						};
					}
					if (uBan.banned_until > now) {
						const remainMin = Math.ceil((uBan.banned_until - now) / 60000);
						return {
							banned: true,
							reason: `BAN規定に達したため利用停止中です（${uBan.ban_count}回目：残り約${remainMin}分）`,
							until: uBan.banned_until,
						};
					}
				}
			}
		} catch {}
		return { banned: false, reason: "", until: 0 };
	}
	async applyStepBan(targetId: string, reasonPrefix: string) {
		await this.ensureBanTables();
		const existingBan = await this.env.DB.prepare(
			`SELECT ban_count, ip_hash FROM user_bans WHERE target_id = ?`,
		)
			.bind(targetId)
			.first<{ ban_count: number; ip_hash: string }>();

		const nextCount = (existingBan?.ban_count || 0) + 1;
		const targetIpHash = existingBan?.ip_hash || "";
		const now = Date.now();

		let bannedUntil = 0;
		let penaltyLabel = "";

		if (nextCount === 1) {
			bannedUntil = now + 10 * 60 * 1000;
			penaltyLabel = "10分間の利用停止（1回目）";
		} else if (nextCount === 2) {
			bannedUntil = now + 20 * 60 * 1000;
			penaltyLabel = "20分間の利用停止（2回目）";
		} else if (nextCount === 3) {
			bannedUntil = now + 30 * 60 * 1000;
			penaltyLabel = "30分間の利用停止（3回目）";
		} else {
			bannedUntil = -1;
			penaltyLabel = "永久IP BAN（4回目）";
			if (targetIpHash) {
				await this.env.DB.prepare(
					`INSERT OR IGNORE INTO banned_ips (ip_hash, banned_at) VALUES (?, ?)`,
				)
					.bind(targetIpHash, now)
					.run();
			}
		}

		await this.env.DB.prepare(
			`INSERT INTO user_bans (target_id, ban_count, banned_until, ip_hash) VALUES (?, ?, ?, ?) ON CONFLICT (target_id) DO UPDATE SET ban_count = ?, banned_until = ?`,
		)
			.bind(targetId, nextCount, bannedUntil, targetIpHash, nextCount, bannedUntil)
			.run();

		this.broadcastMessage({
			type: "user_banned_event",
			targetId,
			banCount: nextCount,
			until: bannedUntil,
			reason: `${reasonPrefix}ため、${penaltyLabel}が適用されました。`,
		});
	}

	cleanupExpired() {
		const now = Date.now();
		const beforeCount = this.messages.length;
		this.messages = this.messages.filter(
			(m) => !m.expiresAt || m.expiresAt > now,
		);
		if (this.messages.length !== beforeCount) {
			this.ctx.storage.sql.exec(
				`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`,
				now,
			);
			this.broadcastMessage({ type: "all", messages: this.messages });
		}
	}

	async onStart() {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, user TEXT, role TEXT, content TEXT, timestamp TEXT, expires_at INTEGER, read_by TEXT)`,
		);
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
		);
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN timestamp TEXT`);
		} catch {}
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN expires_at INTEGER`);
		} catch {}
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN read_by TEXT`);
		} catch {}

		const now = Date.now();
		this.ctx.storage.sql.exec(
			`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`,
			now,
		);

		const rows = this.ctx.storage.sql
			.exec(`SELECT id, user, role, content, timestamp, expires_at as expiresAt, read_by FROM messages`)
			.toArray() as Array<RichChatMessage & { read_by?: string }>;

		this.messages = rows.map((r) => {
			let parsedReadBy: string[] = [];
			try {
				if (r.read_by) parsedReadBy = JSON.parse(r.read_by);
			} catch {}
			return {
				id: r.id,
				user: r.user,
				role: r.role,
				content: r.content,
				timestamp: r.timestamp,
				expiresAt: r.expiresAt,
				readBy: parsedReadBy,
			};
		});
	}

	async onConnect(connection: Connection, ctx: ConnectionContext) {
		const rawIp = ctx.request.headers.get("CF-Connecting-IP") || "";
		if (rawIp) {
			const hashedIp = await hashText(rawIp, "_ip_ban_salt_2026");
			this.ipMap.set(connection.id, hashedIp);
			const status = await this.checkBanStatus("", hashedIp);
			if (status.banned) {
				connection.send(JSON.stringify({ type: "banned", reason: status.reason, until: status.until }));
				connection.close(4003, "IP Banned");
				return;
			}
		}

		this.connUserMap.set(connection.id, "");
		this.cleanupExpired();
		const onlineCount = this.getOnlineUniqueCount();
		const requiredVotes = calcRequiredVotes(onlineCount);

		connection.send(
			JSON.stringify({
				type: "all",
				messages: this.messages,
				onlineCount,
				requiredVotes,
				creatorId: this.getCreatorId(),
				moderators: this.getModerators(),
				roomTitle: this.getRoomTitle(),
			}),
		);
		this.broadcastRoomState();
	}

	onClose(connection: Connection) {
		this.ipMap.delete(connection.id);
		this.connUserMap.delete(connection.id);
		this.broadcastRoomState();
	}

	saveMessage(message: RichChatMessage) {
		this.cleanupExpired();
		const readBy = Array.isArray(message.readBy) ? message.readBy : [];
		const msgWithRead: RichChatMessage = { ...message, readBy };

		const existingMessage = this.messages.find((m) => m.id === message.id);
		if (existingMessage) {
			this.messages = this.messages.map((m) =>
				m.id === message.id ? msgWithRead : m,
			);
		} else {
			this.messages.push(msgWithRead);
		}

		const ts = message.timestamp || "";
		const exp = message.expiresAt ?? null;
		const rbJson = JSON.stringify(readBy);

		this.ctx.storage.sql.exec(
			`INSERT INTO messages (id, user, role, content, timestamp, expires_at, read_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET content = ?, timestamp = ?, expires_at = ?, read_by = ?`,
			message.id,
			message.user,
			message.role,
			message.content,
			ts,
			exp,
			rbJson,
			message.content,
			ts,
			exp,
			rbJson,
		);
	}

	async onMessage(connection: Connection, message: WSMessage) {
		const parsed = JSON.parse(message as string) as Record<string, unknown>;
		const connIpHash = this.ipMap.get(connection.id) || "";

		if (parsed.type === "check_ban") {
			const userId = String(parsed.userId || "").trim();
			if (userId) {
				this.connUserMap.set(connection.id, userId);
				this.broadcastRoomState();
			}
			const status = await this.checkBanStatus(userId, connIpHash);
			if (status.banned) {
				connection.send(JSON.stringify({ type: "banned", reason: status.reason, until: status.until }));
				return;
			}
			if (userId && connIpHash && this.env.DB) {
				try {
					await this.ensureBanTables();
					await this.env.DB.prepare(
						`INSERT INTO user_bans (target_id, ban_count, banned_until, ip_hash) VALUES (?, 0, 0, ?) ON CONFLICT (target_id) DO UPDATE SET ip_hash = ?`,
					)
						.bind(userId, connIpHash, connIpHash)
						.run();
				} catch {}
			}
			return;
		}

		if (parsed.type === "rename_room") {
			const requesterId = String(parsed.userId || "").trim();
			const nextTitle = String(parsed.title || "").trim();
			if (!requesterId || !nextTitle) return;

			const creatorId = this.getCreatorId();
			const mods = this.getModerators();
			const isStaff =
				requesterId === creatorId ||
				requesterId === "katantan" ||
				mods.includes(requesterId);

			if (isStaff) {
				this.saveRoomTitle(nextTitle);
				this.broadcastRoomState();
			}
			return;
		}

		if (parsed.type === "toggle_moderator") {
			const requesterId = String(parsed.userId || "").trim();
			const targetId = String(parsed.targetId || "").trim();
			const creatorId = this.getCreatorId();
			if (!targetId || targetId === creatorId || targetId === "katantan") return;
			if (requesterId !== creatorId && requesterId !== "katantan") return;

			const mods = this.getModerators();
			const nextMods = mods.includes(targetId)
				? mods.filter((id) => id !== targetId)
				: [...mods, targetId];
			this.saveModerators(nextMods);
			this.broadcastRoomState();
			return;
		}

		if (parsed.type === "direct_ban") {
			const requesterId = String(parsed.userId || "").trim();
			const targetId = String(parsed.targetId || "").trim();
			const roomId = String(parsed.roomId || "default").trim();
			if (!requesterId || !targetId || requesterId === targetId) return;

			const creatorId = this.getCreatorId();
			const mods = this.getModerators();
			const isReqStaff = requesterId === creatorId || requesterId === "katantan" || mods.includes(requesterId);
			const isTargetProtected = targetId === creatorId || targetId === "katantan" || mods.includes(targetId);

			if (!isReqStaff || isTargetProtected) return;

			try {
				await this.ensureBanTables();
				await this.env.DB.prepare(`DELETE FROM ban_votes WHERE room_id = ? AND target_id = ?`)
					.bind(roomId, targetId)
					.run();
				await this.applyStepBan(targetId, "部屋管理者・モデレーターによりBAN実行された");
			} catch {}
			return;
		}

		if (parsed.type === "vote_ban") {
			const voterId = String(parsed.voterId || "").trim();
			const targetId = String(parsed.targetId || "").trim();
			const roomId = String(parsed.roomId || "default").trim();
			if (!voterId || !targetId || voterId === targetId) return;

			const creatorId = this.getCreatorId();
			const mods = this.getModerators();
			if (targetId === creatorId || targetId === "katantan" || mods.includes(targetId)) return;

			const onlineCount = this.getOnlineUniqueCount();
			const requiredVotes = calcRequiredVotes(onlineCount);
			if (requiredVotes <= 0) return;

			try {
				await this.ensureBanTables();
				await this.env.DB.prepare(
					`INSERT OR IGNORE INTO ban_votes (room_id, target_id, voter_id) VALUES (?, ?, ?)`,
				)
					.bind(roomId, targetId, voterId)
					.run();

				const countRow = await this.env.DB.prepare(
					`SELECT COUNT(*) as cnt FROM ban_votes WHERE room_id = ? AND target_id = ?`,
				)
					.bind(roomId, targetId)
					.first<{ cnt: number }>();
				const currentVotes = Number(countRow?.cnt || 0);

				if (currentVotes >= requiredVotes) {
					await this.env.DB.prepare(`DELETE FROM ban_votes WHERE room_id = ? AND target_id = ?`)
						.bind(roomId, targetId)
						.run();
					await this.applyStepBan(targetId, `BAN投票が規定票数（${requiredVotes}票）に達した`);
				} else {
					this.broadcastMessage({
						type: "ban_vote_progress",
						targetId,
						votes: currentVotes,
						threshold: requiredVotes,
					});
				}
			} catch {}
			return;
		}

		if (parsed.type === "claim_creator") {
			const candidateId = String(parsed.userId || "").trim();
			if (!candidateId) return;
			let creatorId = this.getCreatorId();
			if (!creatorId) {
				creatorId = candidateId;
				this.ctx.storage.sql.exec(
					`INSERT INTO room_meta (key, val) VALUES ('creator_id', ?)`,
					creatorId,
				);
			}
			this.broadcastRoomState();
			return;
		}

		if (parsed.type === "clear_all") {
			const requesterId = String(parsed.userId || "").trim();
			const creatorId = this.getCreatorId();
			if (creatorId === requesterId || requesterId === "katantan") {
				this.messages = [];
				this.ctx.storage.sql.exec(`DELETE FROM messages`);
				this.broadcastMessage({ type: "all", messages: [] });
			}
			return;
		}

		if (parsed.type === "mark_read") {
			const readerId = String(parsed.readerId || "").trim();
			const readerLabel = String(parsed.readerLabel || "").trim();
			if (!readerId) return;

			let changed = false;
			const updatedPairs: Array<{ id: string; readBy: string[] }> = [];

			this.messages = this.messages.map((m) => {
				if (m.user === readerLabel) return m;
				const current = Array.isArray(m.readBy) ? m.readBy : [];
				if (!current.includes(readerId)) {
					changed = true;
					const next = [...current, readerId];
					updatedPairs.push({ id: m.id, readBy: next });
					this.ctx.storage.sql.exec(
						`UPDATE messages SET read_by = ? WHERE id = ?`,
						JSON.stringify(next),
						m.id,
					);
					return { ...m, readBy: next };
				}
				return m;
			});

			if (changed) {
				this.broadcastMessage({ type: "read_update", updates: updatedPairs });
			}
			return;
		}

		if (parsed.type === "delete_msg") {
			const targetId = String(parsed.id || "");
			if (!targetId) return;
			this.messages = this.messages.filter((m) => m.id !== targetId);
			this.ctx.storage.sql.exec(`DELETE FROM messages WHERE id = ?`, targetId);
			this.broadcastMessage({ type: "delete_msg", id: targetId });
			return;
		}

		if (parsed.type === "auth") {
			const reqId = String(parsed.reqId || "");
			const action = parsed.action as "register" | "login";
			const userId = String(parsed.id || "").trim();
			const password = String(parsed.password || "").trim();
			const nickname = String(parsed.nickname || "").trim() || userId;

			try {
				const banStatus = await this.checkBanStatus(userId, connIpHash);
				if (banStatus.banned) {
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: banStatus.reason }));
					return;
				}
				if (!userId || !password) {
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: "IDとパスワードを入力してください" }));
					return;
				}

				const hashedPassword = await hashText(password, "_chat_salt_2026");

				if (action === "register") {
					if (!/^[a-zA-Z0-9_-]{3,20}$/.test(userId)) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "IDは半角英数字（_ と - も可）の3〜20文字で入力してください",
							}),
						);
						return;
					}

					const existingId = await this.env.DB.prepare(
						`SELECT id FROM users WHERE LOWER(id) = LOWER(?)`,
					)
						.bind(userId)
						.first<{ id: string }>();

					if (existingId) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "そのIDはすでに使われています（大文字・小文字違いも含む）",
							}),
						);
						return;
					}

					const lowerNick = nickname.toLowerCase();
					const forbiddenWords = ["運営", "管理人", "管理者", "公式", "admin", "moderator", "official", "vaultbot"];
					if (
						userId.toLowerCase() !== "katantan" &&
						forbiddenWords.some((w) => lowerNick.includes(w))
					) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "「運営」「管理人」「公式」などの単語は表示名に使えません",
							}),
						);
						return;
					}

					const existingNick = await this.env.DB.prepare(
						`SELECT id FROM users WHERE LOWER(nickname) = LOWER(?)`,
					)
						.bind(nickname)
						.first<{ id: string }>();

					if (existingNick) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "その表示名はすでに他のユーザーに使われています",
							}),
						);
						return;
					}

					await this.env.DB.prepare(`INSERT INTO users (id, password, nickname) VALUES (?, ?, ?)`)
						.bind(userId, hashedPassword, nickname)
						.run();
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: userId, nickname } }));
					return;
				}

				if (action === "login") {
					const existing = await this.env.DB.prepare(
						`SELECT id, password, nickname FROM users WHERE id = ?`,
					)
						.bind(userId)
						.first<{ id: string; password: string; nickname: string }>();

					if (!existing || existing.password !== hashedPassword) {
						connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: "IDまたはパスワードが間違っています" }));
						return;
					}
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: existing.id, nickname: existing.nickname } }));
					return;
				}
			} catch (e: unknown) {
				const msg = e instanceof Error ? e.message : String(e);
				connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: `DBエラー: ${msg}` }));
			}
			return;
		}


					// 3. 表示名（ニックネーム）の重複・運営なりすまし防止
					const lowerNick = nickname.toLowerCase();
					const forbiddenWords = ["運営", "管理人", "管理者", "公式", "admin", "moderator", "official", "vaultbot"];
					if (
						userId.toLowerCase() !== "katantan" &&
						forbiddenWords.some((w) => lowerNick.includes(w))
					) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "「運営」「管理人」「公式」などの単語は表示名に使えません",
							}),
						);
						return;
					}

					const existingNick = await this.env.DB.prepare(
						`SELECT id FROM users WHERE LOWER(nickname) = LOWER(?)`,
					)
						.bind(nickname)
						.first<{ id: string }>();

					if (existingNick) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "その表示名はすでに他のユーザーに使われています",
							}),
						);
						return;
					}

					await this.env.DB.prepare(`INSERT INTO users (id, password, nickname) VALUES (?, ?, ?)`)
						.bind(userId, hashedPassword, nickname)
						.run();
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: userId, nickname } }));
					return;
				}

				if (action === "login") {
					const existing = await this.env.DB.prepare(
						`SELECT id, password, nickname FROM users WHERE id = ?`,
					)
						.bind(userId)
						.first<{ id: string; password: string; nickname: string }>();

					if (!existing || existing.password !== hashedPassword) {
						connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: "IDまたはパスワードが間違っています" }));
						return;
					}
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: existing.id, nickname: existing.nickname } }));
					return;
				}
			} catch (e: unknown) {
				const msg = e instanceof Error ? e.message : String(e);
				connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: `DBエラー: ${msg}` }));
			}
			return;
		}

					await this.env.DB.prepare(`INSERT INTO users (id, password, nickname) VALUES (?, ?, ?)`)
						.bind(userId, hashedPassword, nickname)
						.run();
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: userId, nickname } }));
					return;
				}

				if (action === "login") {
					if (!existing || existing.password !== hashedPassword) {
						connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: "IDまたはパスワードが間違っています" }));
						return;
					}
					connection.send(JSON.stringify({ type: "auth_res", reqId, ok: true, user: { id: existing.id, nickname: existing.nickname } }));
					return;
				}
			} catch (e: unknown) {
				const msg = e instanceof Error ? e.message : String(e);
				connection.send(JSON.stringify({ type: "auth_res", reqId, ok: false, error: `DBエラー: ${msg}` }));
			}
			return;
		}

		if (parsed.type === "sync_rooms") {
			const userId = String(parsed.userId || "");
			try {
				if (!this.env.DB || !userId) return;

				if (parsed.action === "add") {
					await this.env.DB.prepare(
						`INSERT INTO user_rooms (user_id, room_id, room_title, room_type, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (user_id, room_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP`,
					)
						.bind(userId, parsed.roomId, parsed.title, parsed.roomType)
						.run();
				} else if (parsed.action === "rename") {
					await this.env.DB.prepare(
						`INSERT INTO user_rooms (user_id, room_id, room_title, room_type, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (user_id, room_id) DO UPDATE SET room_title = ?, updated_at = CURRENT_TIMESTAMP`,
					)
						.bind(userId, parsed.roomId, parsed.title, parsed.roomType, parsed.title)
						.run();
				} else if (parsed.action === "delete") {
					await this.env.DB.prepare(`DELETE FROM user_rooms WHERE user_id = ? AND room_id = ?`)
						.bind(userId, parsed.roomId)
						.run();
				}

				const { results } = await this.env.DB.prepare(
					`SELECT room_id as id, room_title as title, room_type as type FROM user_rooms WHERE user_id = ? ORDER BY updated_at DESC`,
				)
					.bind(userId)
					.all();

				connection.send(JSON.stringify({ type: "rooms_res", rooms: results || [] }));
			} catch {}
			return;
		}

		if (parsed.type === "add") {
			const senderId = extractUserIdFromLabel(String(parsed.user || ""));
			const banStatus = await this.checkBanStatus(senderId, connIpHash);
			if (banStatus.banned) {
				connection.send(JSON.stringify({ type: "banned", reason: banStatus.reason, until: banStatus.until }));
				return;
			}
		}

		this.broadcastMessage(parsed);
		if (parsed.type === "add" || parsed.type === "update") {
			this.saveMessage(parsed as unknown as RichChatMessage);
		}
	}
}

const CURRENT_APP_VERSION = "2026.12.30-v6";

export default {
	async fetch(request: Request, env: AppEnv): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/api/version") {
			return new Response(JSON.stringify({ version: CURRENT_APP_VERSION }), {
				headers: {
					"Content-Type": "application/json",
					"Cache-Control": "no-store",
				},
			});
		}
		return (
			(await routePartykitRequest(request, env)) ||
			env.ASSETS.fetch(request)
		);
	},
} satisfies ExportedHandler<AppEnv>;
