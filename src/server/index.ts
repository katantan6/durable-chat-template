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

	async onStart() {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, user TEXT, role TEXT, content TEXT, timestamp TEXT)`,
		);
		try {
			this.ctx.storage.sql.exec(`ALTER TABLE messages ADD COLUMN timestamp TEXT`);
		} catch {}

		this.messages = this.ctx.storage.sql
			.exec(`SELECT * FROM messages`)
			.toArray() as RichChatMessage[];
	}

	onConnect(connection: Connection) {
		connection.send(
			JSON.stringify({
				type: "all",
				messages: this.messages,
			}),
		);
	}

	saveMessage(message: RichChatMessage) {
		const existingMessage = this.messages.find((m) => m.id === message.id);
		if (existingMessage) {
			this.messages = this.messages.map((m) =>
				m.id === message.id ? message : m,
			);
		} else {
			this.messages.push(message);
		}

		const ts = message.timestamp || "";
		this.ctx.storage.sql.exec(
			`INSERT INTO messages (id, user, role, content, timestamp) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET content = ?, timestamp = ?`,
			message.id,
			message.user,
			message.role,
			message.content,
			ts,
			message.content,
			ts,
		);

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

	async onMessage(connection: Connection, message: WSMessage) {
		const parsed = JSON.parse(message as string) as Record<string, unknown>;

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
