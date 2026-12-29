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

	onMessage(connection: Connection, message: WSMessage) {
		this.broadcastMessage(JSON.parse(message as string));
		const parsed = JSON.parse(message as string) as Message;
		if (parsed.type === "add" || parsed.type === "update") {
			this.saveMessage(parsed);
		}
	}
}

export default {
	async fetch(request: Request, env: AppEnv): Promise<Response> {
		const url = new URL(request.url);

		// プロキシ制限を避けるため /user-gate を使用
		if (url.pathname.endsWith("/user-gate") && request.method === "POST") {
			try {
				if (!env.DB) {
					return Response.json(
						{ ok: false, error: "DBバインディングが見つかりません" },
						{ status: 500 },
					);
				}

				await env.DB.prepare(
					`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, password TEXT NOT NULL, nickname TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
				).run();

				const body = (await request.json()) as {
					action: "register" | "login";
					id: string;
					password: string;
					nickname?: string;
				};

				const userId = body.id?.trim();
				const password = body.password?.trim();
				const nickname = body.nickname?.trim() || userId;

				if (!userId || !password) {
					return Response.json(
						{ ok: false, error: "IDとパスワードを入力してください" },
						{ status: 400 },
					);
				}

				const existing = await env.DB.prepare(
					`SELECT id, password, nickname FROM users WHERE id = ?`,
				)
					.bind(userId)
					.first<{ id: string; password: string; nickname: string }>();

				if (body.action === "register") {
					if (existing) {
						return Response.json(
							{ ok: false, error: "そのIDはすでに使われています" },
							{ status: 400 },
						);
					}
					await env.DB.prepare(
						`INSERT INTO users (id, password, nickname) VALUES (?, ?, ?)`,
					)
						.bind(userId, password, nickname)
						.run();

					return Response.json({
						ok: true,
						user: { id: userId, nickname },
					});
				}

				if (body.action === "login") {
					if (!existing || existing.password !== password) {
						return Response.json(
							{ ok: false, error: "IDまたはパスワードが間違っています" },
							{ status: 401 },
						);
					}
					return Response.json({
						ok: true,
						user: { id: existing.id, nickname: existing.nickname },
					});
				}
			} catch (e: unknown) {
				const msg = e instanceof Error ? e.message : String(e);
				return Response.json(
					{ ok: false, error: `DBエラー: ${msg}` },
					{ status: 500 },
				);
			}
		}

		// ルーム同期も /room-sync に変更
		if (url.pathname.endsWith("/room-sync")) {
			try {
				if (env.DB) {
					await env.DB.prepare(
						`CREATE TABLE IF NOT EXISTS user_rooms (user_id TEXT NOT NULL, room_id TEXT NOT NULL, room_title TEXT NOT NULL, room_type TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, room_id))`,
					).run();
				}

				if (request.method === "GET") {
					const userId = url.searchParams.get("userId");
					if (!userId || !env.DB) return Response.json({ rooms: [] });
					const { results } = await env.DB.prepare(
						`SELECT room_id as id, room_title as title, room_type as type FROM user_rooms WHERE user_id = ? ORDER BY updated_at DESC`,
					)
						.bind(userId)
						.all();
					return Response.json({ rooms: results || [] });
				}

				if (request.method === "POST") {
					const body = (await request.json()) as {
						userId: string;
						roomId: string;
						title: string;
						type: "open" | "private";
					};
					if (env.DB) {
						await env.DB.prepare(
							`INSERT INTO user_rooms (user_id, room_id, room_title, room_type, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (user_id, room_id) DO UPDATE SET room_title = ?, updated_at = CURRENT_TIMESTAMP`,
						)
							.bind(body.userId, body.roomId, body.title, body.type, body.title)
							.run();
					}
					return Response.json({ ok: true });
				}
			} catch {
				return Response.json({ ok: false, rooms: [] });
			}
		}

		return (
			(await routePartykitRequest(request, env)) ||
			env.ASSETS.fetch(request)
		);
	},
} satisfies ExportedHandler<AppEnv>;
