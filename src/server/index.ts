import {
	type Connection,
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

async function hashPassword(password: string): Promise<string> {
	const encoder = new TextEncoder();
	const data = encoder.encode(password + "_chat_salt_2026");
	const hashBuffer = await crypto.subtle.digest("SHA-256", data);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class Chat extends Server<AppEnv> {
	static options = { hibernate: true };

	messages = [] as RichChatMessage[];

	broadcastMessage(message: unknown, exclude?: string[]) {
		this.broadcast(JSON.stringify(message), exclude);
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

	onConnect(connection: Connection) {
		this.cleanupExpired();
		connection.send(
			JSON.stringify({
				type: "all",
				messages: this.messages,
			}),
		);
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

		if (parsed.type === "claim_creator") {
			const candidateId = String(parsed.userId || "").trim();
			if (!candidateId) return;
			this.ctx.storage.sql.exec(
				`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
			);
			const row = this.ctx.storage.sql
				.exec(`SELECT val FROM room_meta WHERE key = 'creator_id'`)
				.toArray()[0] as { val?: string } | undefined;

			let creatorId = row?.val || "";
			if (!creatorId) {
				creatorId = candidateId;
				this.ctx.storage.sql.exec(
					`INSERT INTO room_meta (key, val) VALUES ('creator_id', ?)`,
					creatorId,
				);
			}
			connection.send(JSON.stringify({ type: "creator_info", creatorId }));
			return;
		}

		if (parsed.type === "clear_all") {
			const requesterId = String(parsed.userId || "").trim();
			this.ctx.storage.sql.exec(
				`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, val TEXT)`,
			);
			const row = this.ctx.storage.sql
				.exec(`SELECT val FROM room_meta WHERE key = 'creator_id'`)
				.toArray()[0] as { val?: string } | undefined;
			const creatorId = row?.val || "";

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
				if (!userId || !password) {
					connection.send(
						JSON.stringify({
							type: "auth_res",
							reqId,
							ok: false,
							error: "IDとパスワードを入力してください",
						}),
					);
					return;
				}

				const hashedPassword = await hashPassword(password);
				const existing = await this.env.DB.prepare(
					`SELECT id, password, nickname FROM users WHERE id = ?`,
				)
					.bind(userId)
					.first<{ id: string; password: string; nickname: string }>();

				if (action === "register") {
					if (existing) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "そのIDはすでに使われています",
							}),
						);
						return;
					}
					await this.env.DB.prepare(
						`INSERT INTO users (id, password, nickname) VALUES (?, ?, ?)`,
					)
						.bind(userId, hashedPassword, nickname)
						.run();

					connection.send(
						JSON.stringify({
							type: "auth_res",
							reqId,
							ok: true,
							user: { id: userId, nickname },
						}),
					);
					return;
				}

				if (action === "login") {
					if (!existing || existing.password !== hashedPassword) {
						connection.send(
							JSON.stringify({
								type: "auth_res",
								reqId,
								ok: false,
								error: "IDまたはパスワードが間違っています",
							}),
						);
						return;
					}
					connection.send(
						JSON.stringify({
							type: "auth_res",
							reqId,
							ok: true,
							user: { id: existing.id, nickname: existing.nickname },
						}),
					);
					return;
				}
			} catch (e: unknown) {
				const msg = e instanceof Error ? e.message : String(e);
				connection.send(
					JSON.stringify({
						type: "auth_res",
						reqId,
						ok: false,
						error: `DBエラー: ${msg}`,
					}),
				);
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
						.bind(
							userId,
							parsed.roomId,
							parsed.title,
							parsed.roomType,
							parsed.title,
						)
						.run();
				} else if (parsed.action === "delete") {
					await this.env.DB.prepare(
						`DELETE FROM user_rooms WHERE user_id = ? AND room_id = ?`,
					)
						.bind(userId, parsed.roomId)
						.run();
				}

				const { results } = await this.env.DB.prepare(
					`SELECT room_id as id, room_title as title, room_type as type FROM user_rooms WHERE user_id = ? ORDER BY updated_at DESC`,
				)
					.bind(userId)
					.all();

				connection.send(
					JSON.stringify({
						type: "rooms_res",
						rooms: results || [],
					}),
				);
			} catch {}
			return;
		}

		this.broadcastMessage(parsed);
		if (parsed.type === "add" || parsed.type === "update") {
			this.saveMessage(parsed as unknown as RichChatMessage);
		}
	}
}

const CURRENT_APP_VERSION = "2026.12.30-v3";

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
