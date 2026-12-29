import {
	type Connection,
	Server,
	type WSMessage,
	routePartykitRequest,
} from "partyserver";

import type { ChatMessage, Message } from "../shared";

interface AppEnv extends Env {
	DB: D1Database;
}

export class Chat extends Server<AppEnv> {
	static options = { hibernate: true };

	messages = [] as ChatMessage[];

	broadcastMessage(message: Message, exclude?: string[]) {
		this.broadcast(JSON.stringify(message), exclude);
	}

	async onStart() {
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, user TEXT, role TEXT, content TEXT)`,
		);

		this.messages = this.ctx.storage.sql
			.exec(`SELECT * FROM messages`)
			.toArray() as ChatMessage[];
	}

	onConnect(connection: Connection) {
		connection.send(
			JSON.stringify({
				type: "all",
				messages: this.messages,
			} satisfies Message),
		);
	}

	saveMessage(message: ChatMessage) {
		const existingMessage = this.messages.find((m) => m.id === message.id);
		if (existingMessage) {
			this.messages = this.messages.map((m) => {
				if (m.id === message.id) {
					return message;
				}
				return m;
			});
		} else {
			this.messages.push(message);
		}

		this.ctx.storage.sql.exec(
			`INSERT INTO messages (id, user, role, content) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET content = ?`,
			message.id,
			message.user,
			message.role,
			message.content,
			message.content,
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

		// WebSocket経由のアカウント登録・ログイン処理
		if (parsed.type === "auth") {
			const reqId = parsed.reqId as string;
			const action = parsed.action as "register" | "login";
			const userId = String(parsed.id || "").trim();
			const password = String(parsed.password || "").trim();
			const nickname = String(parsed.nickname || "").trim() || userId;

			try {
				if (!this.env.DB) {
					connection.send(
						JSON.stringify({
							type: "auth_res",
							reqId,
							ok: false,
							error: "DBバインディングが見つかりません",
						}),
					);
					return;
				}

				await this.env.DB.prepare(
					`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, password TEXT NOT NULL, nickname TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
				).run();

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
						.bind(userId, password, nickname)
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
					if (!existing || existing.password !== password) {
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

		// WebSocket経由のルーム履歴同期
		if (parsed.type === "sync_rooms") {
			const userId = String(parsed.userId || "");
			try {
				if (!this.env.DB || !userId) return;
				await this.env.DB.prepare(
					`CREATE TABLE IF NOT EXISTS user_rooms (user_id TEXT NOT NULL, room_id TEXT NOT NULL, room_title TEXT NOT NULL, room_type TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, room_id))`,
				).run();

				if (parsed.action === "add") {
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

		this.broadcastMessage(parsed as unknown as Message);
		if (parsed.type === "add" || parsed.type === "update") {
			this.saveMessage(parsed as unknown as ChatMessage);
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
