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

	// 2時間経過して期限切れになった画像を掃除する関数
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
			`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, user TEXT, role TEXT, content TEXT, timestamp TEXT, expires_at INTEGER)`,
		);
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN timestamp TEXT`);
		} catch {}
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN expires_at INTEGER`);
		} catch {}

		const now = Date.now();
		this.ctx.storage.sql.exec(
			`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`,
			now,
		);

		const rows = this.ctx.storage.sql
			.exec(`SELECT id, user, role, content, timestamp, expires_at as expiresAt FROM messages`)
			.toArray() as RichChatMessage[];
		this.messages = rows;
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
		const existingMessage = this.messages.find((m) => m.id === message.id);
		if (existingMessage) {
			this.messages = this.messages.map((m) =>
				m.id === message.id ? message : m,
			);
		} else {
			this.messages.push(message);
		}

		const ts = message.timestamp || "";
		const exp = message.expiresAt ?? null;
		this.ctx.storage.sql.exec(
			`INSERT INTO messages (id, user, role, content, timestamp, expires_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET content = ?, timestamp = ?, expires_at = ?`,
			message.id,
			message.user,
			message.role,
			message.content,
			ts,
			exp,
			message.content,
			ts,
			exp,
		);

		// 画像（expiresAtあり）はD1の容量節約のため保存せず、文字メッセージのみD1に保存
		if (!exp) {
			try {
				this.env.DB.prepare(
					`INSERT INTO messages (id, room_id, user_id, sender_name, content) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET content = ?`,
				)
					.bind(
						message.id,
						this.name || "default",
						message.user,
						message.user,
						message.content,
						message.content,
					)
					.run();
			} catch {}
		}
	}

	async onMessage(connection: Connection, message: WSMessage) {
		const parsed = JSON.parse(message as string) as Record<string, unknown>;

		if (parsed.type === "delete_msg") {
			const targetId = String(parsed.id || "");
			if (!targetId) return;
			this.messages = this.messages.filter((m) => m.id !== targetId);
			this.ctx.storage.sql.exec(`DELETE FROM messages WHERE id = ?`, targetId);
			try {
				await this.env.DB.prepare(`DELETE FROM messages WHERE id = ?`)
					.bind(targetId)
					.run();
			} catch {}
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

export default {
	async fetch(request: Request, env: AppEnv): Promise<Response> {
		return (
			(await routePartykitRequest(request, env)) ||
			env.ASSETS.fetch(request)
		);
	},
} satisfies ExportedHandler<AppEnv>;
