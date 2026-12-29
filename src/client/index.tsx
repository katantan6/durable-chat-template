import { createRoot } from "react-dom/client";
import { usePartySocket } from "partysocket/react";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
	BrowserRouter,
	Routes,
	Route,
	Navigate,
	useParams,
	useNavigate,
	useLocation,
} from "react-router";
import { nanoid } from "nanoid";

import type { ChatMessage } from "../shared";

type RichChatMessage = ChatMessage & { timestamp?: string };
type UserAccount = { id: string; nickname: string };
type RoomItem = { id: string; title: string; type: "open" | "private"; key?: string };

const DEFAULT_OPEN_CHATS: RoomItem[] = [
	{ id: "open-zatsudan-v2", title: "みんなの雑談広場", type: "open" },
	{ id: "open-game-v2", title: "ゲーム・趣味トーク", type: "open" },
	{ id: "open-soudan-v2", title: "なんでも質問・相談室", type: "open" },
];

async function clientHash(text: string): Promise<string> {
	const data = new TextEncoder().encode(text + "_e2ee_client_salt");
	const buf = await crypto.subtle.digest("SHA-256", data);
	return Array.from(new Uint8Array(buf))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
	const raw = new TextEncoder().encode(secret);
	const hash = await crypto.subtle.digest("SHA-256", raw);
	return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, [
		"encrypt",
		"decrypt",
	]);
}

async function encryptText(plain: string, secret: string): Promise<string> {
	try {
		const key = await deriveAesKey(secret);
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const encoded = new TextEncoder().encode(plain);
		const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
		const combined = new Uint8Array(iv.length + cipher.byteLength);
		combined.set(iv, 0);
		combined.set(new Uint8Array(cipher), iv.length);
		return "ENC:" + btoa(String.fromCharCode(...combined));
	} catch {
		return plain;
	}
}

async function decryptText(cipherText: string, secret: string): Promise<string> {
	if (!cipherText.startsWith("ENC:")) return cipherText;
	try {
		const bin = atob(cipherText.slice(4));
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		const iv = bytes.slice(0, 12);
		const data = bytes.slice(12);
		const key = await deriveAesKey(secret);
		const dec = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
		return new TextDecoder().decode(dec);
	} catch {
		return "🔒 [暗号鍵が違うため解読できません]";
	}
}

function formatNowDateTime(): string {
	const now = new Date();
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, "0");
	const d = String(now.getDate()).padStart(2, "0");
	const hh = String(now.getHours()).padStart(2, "0");
	const mm = String(now.getMinutes()).padStart(2, "0");
	return `${y}/${m}/${d} ${hh}:${mm}`;
}

function useAuth() {
	const [user, setUser] = useState<UserAccount | null>(() => {
		try {
			const saved = localStorage.getItem("chat_saved_account");
			return saved ? JSON.parse(saved) : null;
		} catch {
			return null;
		}
	});

	const loginUser = (account: UserAccount) => {
		setUser(account);
		localStorage.setItem("chat_saved_account", JSON.stringify(account));
	};

	const logoutUser = () => {
		localStorage.clear();
		setUser(null);
	};

	return { user, loginUser, logoutUser };
}

function AuthScreen({ onLogin }: { onLogin: (u: UserAccount) => void }) {
	const [isRegister, setIsRegister] = useState(false);
	const [id, setId] = useState("");
	const [password, setPassword] = useState("");
	const [nickname, setNickname] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);
	const pendingReqId = useRef<string | null>(null);

	const authSocket = usePartySocket({
		party: "chat",
		room: "__global_auth__",
		onMessage: (evt) => {
			const data = JSON.parse(evt.data as string);
			if (data.type === "auth_res" && data.reqId === pendingReqId.current) {
				setLoading(false);
				if (!data.ok || !data.user) {
					setError(data.error || "エラーが発生しました");
				} else {
					onLogin(data.user);
				}
			}
		},
	});

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError("");

		if (authSocket.readyState !== WebSocket.OPEN) {
			setLoading(true);
			setTimeout(() => {
				if (authSocket.readyState !== WebSocket.OPEN) {
					setLoading(false);
					setError("通信が混み合っています。もう一度押してください");
				}
			}, 2500);
			return;
		}

		setLoading(true);
		const reqId = nanoid(8);
		pendingReqId.current = reqId;
		const safePassword = await clientHash(password);

		authSocket.send(
			JSON.stringify({
				type: "auth",
				reqId,
				action: isRegister ? "register" : "login",
				id,
				password: safePassword,
				nickname,
			}),
		);

		setTimeout(() => {
			setLoading((prev) => {
				if (prev) setError("応答が遅延しています。もう一度お試しください");
				return false;
			});
		}, 3000);
	};

	return (
		<div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100dvh", backgroundColor: "#273246", fontFamily: "sans-serif", padding: "16px" }}>
			<div style={{ width: "100%", maxWidth: "380px", backgroundColor: "#ffffff", borderRadius: "16px", padding: "28px 24px", boxShadow: "0 10px 30px rgba(0,0,0,0.3)" }}>
				<div style={{ textAlign: "center", fontWeight: "bold", fontSize: "22px", color: "#06c755", marginBottom: "6px" }}>
					E2EE 暗号化チャット
				</div>
				<div style={{ textAlign: "center", fontSize: "13px", color: "#666", marginBottom: "20px" }}>
					{isRegister ? "新しいアカウントを作成（完全暗号化）" : "アカウントにログイン"}
				</div>

				{error && (
					<div style={{ backgroundColor: "#ffecec", color: "#d93025", padding: "10px", borderRadius: "8px", fontSize: "12px", marginBottom: "14px", textAlign: "center" }}>
						{error}
					</div>
				)}

				<form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}>ログインID（半角英数字）</label>
						<input
							type="text"
							required
							placeholder="例: taro123"
							value={id}
							onChange={(e) => setId(e.target.value)}
							style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #ccc", fontSize: "14px" }}
						/>
					</div>

					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}>パスワード</label>
						<input
							type="password"
							required
							placeholder="パスワードを入力"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #ccc", fontSize: "14px" }}
						/>
					</div>

					{isRegister && (
						<div>
							<label style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}>チャットで表示する名前</label>
							<input
								type="text"
								required
								placeholder="例: たろう"
								value={nickname}
								onChange={(e) => setNickname(e.target.value)}
								style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #ccc", fontSize: "14px" }}
							/>
						</div>
					)}

					<button
						type="submit"
						disabled={loading}
						style={{ marginTop: "6px", marginBottom: 0, backgroundColor: loading ? "#88d8a8" : "#06c755", color: "#fff", border: "none", borderRadius: "8px", padding: "12px", fontWeight: "bold", fontSize: "15px", cursor: "pointer" }}
					>
						{loading ? "接続中..." : isRegister ? "アカウントを作成して開始" : "ログイン"}
					</button>
				</form>

				<div style={{ textAlign: "center", marginTop: "16px" }}>
					<button
						type="button"
						onClick={() => {
							setIsRegister(!isRegister);
							setError("");
							setLoading(false);
						}}
						style={{ background: "none", border: "none", color: "#273246", textDecoration: "underline", fontSize: "13px", cursor: "pointer", margin: 0 }}
					>
						{isRegister ? "すでにアカウントをお持ちの方はこちら（ログイン）" : "初めての方はこちら（新規アカウント作成）"}
					</button>
				</div>
			</div>
		</div>
	);
}

function MainLayout({ user, onLogout }: { user: UserAccount; onLogout: () => void }) {
	const storageKey = `chat_room_history_${user.id}`;
	const [rooms, setRooms] = useState<RoomItem[]>(() => {
		try {
			const saved = localStorage.getItem(storageKey);
			if (saved) return JSON.parse(saved);
		} catch {}
		return DEFAULT_OPEN_CHATS;
	});
	const [messages, setMessages] = useState<RichChatMessage[]>([]);
	const [copied, setCopied] = useState(false);
	const [targetUserId, setTargetUserId] = useState("");
	const { room } = useParams();
	const location = useLocation();
	const navigate = useNavigate();
	const listContainerRef = useRef<HTMLDivElement>(null);

	const hashKey = new URLSearchParams(location.hash.replace(/^#/, "")).get("k");
	const savedRoomObj = rooms.find((r) => r.id === room);
	const roomSecret = hashKey || savedRoomObj?.key || `default_room_secret_${room}`;

	useEffect(() => {
		if (room && hashKey) {
			setRooms((prev) => {
				const updated = prev.map((r) => (r.id === room ? { ...r, key: hashKey } : r));
				localStorage.setItem(storageKey, JSON.stringify(updated));
				return updated;
			});
		}
	}, [room, hashKey]);

	const decryptMessageItem = async (msg: RichChatMessage): Promise<RichChatMessage> => {
		const plain = await decryptText(msg.content, roomSecret);
		return { ...msg, content: plain };
	};

	const socket = usePartySocket({
		party: "chat",
		room: room || "open-zatsudan-v2",
		onOpen: () => {
			if (room) {
				const isOpen = room.startsWith("open-");
				const existing = rooms.find((r) => r.id === room);
				const defaultObj = DEFAULT_OPEN_CHATS.find((d) => d.id === room);
				const title = existing?.title || defaultObj?.title || (isOpen ? room.replace("open-", "") : decodeURIComponent(room));
				socket.send(
					JSON.stringify({
						type: "sync_rooms",
						action: "add",
						userId: user.id,
						roomId: room,
						title,
						roomType: isOpen ? "open" : "private",
					}),
				);
			}
		},
		onMessage: async (evt) => {
			const data = JSON.parse(evt.data as string);
			if (data.type === "rooms_res" && Array.isArray(data.rooms)) {
				setRooms((prev) => {
					const map = new Map<string, RoomItem>();
					prev.forEach((r) => map.set(r.id, r));
					data.rooms.forEach((r: RoomItem) => {
						const old = map.get(r.id);
						map.set(r.id, { ...r, key: old?.key });
					});
					DEFAULT_OPEN_CHATS.forEach((r) => {
						if (!map.has(r.id)) map.set(r.id, r);
					});
					const merged = Array.from(map.values());
					localStorage.setItem(storageKey, JSON.stringify(merged));
					return merged;
				});
				return;
			}

			if (data.type === "add") {
				const dec = await decryptMessageItem(data as RichChatMessage);
				setMessages((prev) => {
					const idx = prev.findIndex((m) => m.id === dec.id);
					if (idx === -1) return [...prev, dec];
					return prev.map((m, i) => (i === idx ? dec : m));
				});
			} else if (data.type === "update") {
				const dec = await decryptMessageItem(data as RichChatMessage);
				setMessages((prev) => prev.map((m) => (m.id === dec.id ? dec : m)));
			} else if (data.type === "all") {
				const list = (data.messages || []) as RichChatMessage[];
				const decList = await Promise.all(list.map(decryptMessageItem));
				setMessages(decList);
			}
		},
	});

	useEffect(() => {
		if (room) {
			setMessages([]);
			setRooms((prev) => {
				if (prev.some((r) => r.id === room)) return prev;
				const isOpen = room.startsWith("open-");
				const newRoom: RoomItem = {
					id: room,
					title: isOpen ? room.replace("open-", "") : decodeURIComponent(room),
					type: isOpen ? "open" : "private",
					key: hashKey || undefined,
				};
				const updated = [newRoom, ...prev];
				localStorage.setItem(storageKey, JSON.stringify(updated));
				return updated;
			});
		}
	}, [room]);

	// アニメーションなしで最初から一番下を表示する
	useLayoutEffect(() => {
		const el = listContainerRef.current;
		if (el) {
			el.scrollTop = el.scrollHeight;
		}
	}, [messages]);

	const handleStartDirectChat = (e: React.FormEvent) => {
		e.preventDefault();
		const target = targetUserId.trim();
		if (!target) return;
		const pair = [user.id, target].sort().join("_");
		const dmRoomId = `dm-${encodeURIComponent(pair)}`;
		setRooms((prev) => {
			if (prev.some((r) => r.id === dmRoomId)) return prev;
			const updated: RoomItem[] = [{ id: dmRoomId, title: `${target} との個人チャット`, type: "private" }, ...prev];
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});
		setTargetUserId("");
		navigate(`/${dmRoomId}`);
	};

	const handleCreateSecretRoom = () => {
		const newId = `private-${nanoid(8)}`;
		const newKey = nanoid(24);
		setRooms((prev) => {
			const updated: RoomItem[] = [{ id: newId, title: "秘密の暗号化ルーム", type: "private", key: newKey }, ...prev];
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});
		navigate(`/${newId}#k=${newKey}`);
	};

	// 個人チャットを一覧から削除する関数
	const handleDeleteRoom = (e: React.MouseEvent, targetRoomId: string) => {
		e.stopPropagation();
		if (!window.confirm("このトークルームを一覧から削除しますか？")) return;

		setRooms((prev) => {
			const updated = prev.filter((r) => r.id !== targetRoomId);
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});

		socket.send(
			JSON.stringify({
				type: "sync_rooms",
				action: "delete",
				userId: user.id,
				roomId: targetRoomId,
			}),
		);

		if (room === targetRoomId) {
			navigate("/open-zatsudan-v2");
		}
	};

	const displayRoomName = savedRoomObj
		? savedRoomObj.title
		: room?.startsWith("open-")
			? room.replace("open-", "")
			: decodeURIComponent(room || "みんなの雑談広場");

	const handleRenameRoom = () => {
		if (!room) return;
		const newTitle = window.prompt("新しい部屋の名前を入力してください：", displayRoomName);
		if (!newTitle || !newTitle.trim()) return;
		const trimmed = newTitle.trim();
		const isOpen = room.startsWith("open-");
		const roomType: "open" | "private" = isOpen ? "open" : "private";

		setRooms((prev) => {
			const updated = prev.map((r) => (r.id === room ? { ...r, title: trimmed } : r));
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});

		socket.send(
			JSON.stringify({
				type: "sync_rooms",
				action: "rename",
				userId: user.id,
				roomId: room,
				title: trimmed,
				roomType,
			}),
		);
	};

	const copyInviteLink = () => {
		const base = `${window.location.origin}/${room}`;
		const inviteUrl = savedRoomObj?.key ? `${base}#k=${savedRoomObj.key}` : window.location.href;
		navigator.clipboard.writeText(inviteUrl);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	const mySenderLabel = `${user.nickname} (@${user.id})`;

	return (
		<div style={{ display: "flex", height: "100dvh", maxWidth: "960px", margin: "0 auto", backgroundColor: "#7494c0", fontFamily: "sans-serif", boxShadow: "0 0 25px rgba(0,0,0,0.25)", overflow: "hidden" }}>
			<div style={{ width: "280px", flexShrink: 0, backgroundColor: "#ffffff", borderRight: "1px solid #dcdcdc", display: "flex", flexDirection: "column", height: "100%" }}>
				<div style={{ backgroundColor: "#273246", color: "#ffffff", padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
					<div style={{ minWidth: 0 }}>
						<div style={{ fontWeight: "bold", fontSize: "15px" }}>{user.nickname}</div>
						<div style={{ fontSize: "11px", color: "#aab4c8" }}>ID: @{user.id}</div>
					</div>
					<button
						type="button"
						onClick={onLogout}
						style={{ backgroundColor: "#3b4a66", color: "#fff", border: "none", borderRadius: "8px", padding: "4px 8px", fontSize: "11px", cursor: "pointer", margin: 0 }}
					>
						ログアウト
					</button>
				</div>

				<div style={{ padding: "10px", borderBottom: "1px solid #eee", backgroundColor: "#f8f9fa" }}>
					<form onSubmit={handleStartDirectChat} style={{ display: "flex", gap: "4px", marginBottom: "6px" }}>
						<input
							type="text"
							placeholder="相手のログインIDを入力..."
							value={targetUserId}
							onChange={(e) => setTargetUserId(e.target.value)}
							style={{ flex: 1, margin: 0, padding: "4px 8px", borderRadius: "6px", border: "1px solid #ccc", fontSize: "12px", height: "30px" }}
						/>
						<button
							type="submit"
							style={{ margin: 0, backgroundColor: "#06c755", color: "#fff", border: "none", borderRadius: "6px", padding: "0 10px", fontWeight: "bold", fontSize: "11px", cursor: "pointer", height: "30px" }}
						>
							トーク
						</button>
					</form>
					<button
						type="button"
						onClick={handleCreateSecretRoom}
						style={{ width: "100%", margin: 0, backgroundColor: "#ffffff", color: "#273246", border: "1px solid #ccc", borderRadius: "6px", padding: "5px", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }}
					>
						＋ 完全暗号化の秘密部屋を作る
					</button>
				</div>

				<div style={{ flex: 1, overflowY: "auto" }}>
					{rooms.map((item) => {
						const isSelected = room === item.id;
						const targetPath = item.key ? `/${item.id}#k=${item.key}` : `/${item.id}`;
						return (
							<div
								key={item.id}
								onClick={() => navigate(targetPath)}
								style={{ padding: "12px 14px", borderBottom: "1px solid #f0f0f0", backgroundColor: isSelected ? "#e8f3ff" : "#ffffff", cursor: "pointer", display: "flex", alignItems: "center", gap: "10px" }}
							>
								<div style={{ width: "36px", height: "36px", borderRadius: "50%", backgroundColor: item.type === "open" ? "#06c755" : "#4a658a", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: "bold", fontSize: "14px", flexShrink: 0 }}>
									{item.type === "open" ? "#" : "🔒"}
								</div>
								<div style={{ minWidth: 0, flex: 1 }}>
									<div style={{ fontWeight: "bold", fontSize: "13px", color: "#111", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
										{item.title}
									</div>
									<div style={{ fontSize: "11px", color: "#888" }}>
										{item.type === "open" ? "E2EEオープンチャット" : "E2EE個人チャット"}
									</div>
								</div>
								{item.type === "private" && (
									<button
										type="button"
										onClick={(e) => handleDeleteRoom(e, item.id)}
										title="トークを削除"
										style={{ background: "none", border: "none", color: "#999", fontSize: "14px", cursor: "pointer", padding: "4px", margin: 0, flexShrink: 0 }}
									>
										×
									</button>
								)}
							</div>
						);
					})}
				</div>
			</div>

			<div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, backgroundColor: "#7494c0" }}>
				<div style={{ backgroundColor: "#273246", color: "#ffffff", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0, borderLeft: "1px solid #3a4863", gap: "8px" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
						<div style={{ fontWeight: "bold", fontSize: "15px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
							🔐 {displayRoomName}
						</div>
						<button
							type="button"
							onClick={handleRenameRoom}
							style={{ backgroundColor: "transparent", color: "#ccc", border: "1px solid #556688", borderRadius: "8px", padding: "2px 8px", fontSize: "11px", cursor: "pointer", margin: 0, flexShrink: 0 }}
						>
							名前変更 ✏️
						</button>
					</div>

					<button
						type="button"
						onClick={copyInviteLink}
						style={{ backgroundColor: copied ? "#06c755" : "#3b4a66", color: "#fff", border: "none", borderRadius: "12px", padding: "5px 12px", fontSize: "12px", cursor: "pointer", margin: 0, flexShrink: 0 }}
					>
						{copied ? "鍵付きURLをコピー！" : "招待URLをコピー"}
					</button>
				</div>

				<div ref={listContainerRef} style={{ flex: 1, overflowY: "auto", padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
					{messages.map((message) => {
						const isMe = message.user === mySenderLabel;
						return (
							<div key={message.id} style={{ display: "flex", flexDirection: "column", alignItems: isMe ? "flex-end" : "flex-start" }}>
								{!isMe && (
									<div style={{ fontSize: "11px", color: "#ffffff", marginBottom: "4px", marginLeft: "4px" }}>
										{message.user}
									</div>
								)}
								<div style={{ display: "flex", alignItems: "flex-end", gap: "6px", flexDirection: isMe ? "row-reverse" : "row", maxWidth: "85%" }}>
									<div style={{ backgroundColor: isMe ? "#8de055" : "#ffffff", color: "#111111", padding: "10px 14px", borderRadius: "18px", borderTopRightRadius: isMe ? "4px" : "18px", borderTopLeftRadius: isMe ? "18px" : "4px", wordBreak: "break-word", fontSize: "15px", lineHeight: "1.4", boxShadow: "0 1px 2px rgba(0,0,0,0.1)" }}>
										{message.content}
									</div>
									{message.timestamp && (
										<div style={{ fontSize: "10px", color: "#eef3fa", whiteSpace: "nowrap", flexShrink: 0 }}>
											{message.timestamp}
										</div>
									)}
								</div>
							</div>
						);
					})}
				</div>

				<form
					style={{ backgroundColor: "#ffffff", padding: "10px 14px", display: "flex", alignItems: "center", gap: "8px", margin: 0, borderTop: "1px solid #ddd", flexShrink: 0 }}
					onSubmit={async (e) => {
						e.preventDefault();
						const input = e.currentTarget.elements.namedItem("content") as HTMLInputElement;
						const text = input.value.trim();
						if (!text) return;
						input.value = "";

						const id = nanoid(8);
						const timestamp = formatNowDateTime();
						const encryptedContent = await encryptText(text, roomSecret);

						setMessages((prev) => [
							...prev,
							{ id, content: text, user: mySenderLabel, role: "user", timestamp },
						]);

						socket.send(
							JSON.stringify({
								type: "add",
								id,
								content: encryptedContent,
								user: mySenderLabel,
								role: "user",
								timestamp,
							}),
						);
					}}
				>
					<input
						type="text"
						name="content"
						placeholder="暗号化メッセージを入力..."
						autoComplete="off"
						style={{ flex: 1, margin: 0, borderRadius: "20px", backgroundColor: "#f2f3f5", border: "none", padding: "8px 16px", fontSize: "15px", height: "40px" }}
					/>
					<button
						type="submit"
						style={{ margin: 0, backgroundColor: "#06c755", color: "#ffffff", border: "none", borderRadius: "20px", padding: "0 18px", height: "40px", fontWeight: "bold", fontSize: "14px", cursor: "pointer", lineHeight: "40px" }}
					>
						送信
					</button>
				</form>
			</div>
		</div>
	);
}

function AppWrapper() {
	const { user, loginUser, logoutUser } = useAuth();
	if (!user) return <AuthScreen onLogin={loginUser} />;

	return (
		<BrowserRouter>
			<Routes>
				<Route path="/" element={<Navigate to="/open-zatsudan-v2" />} />
				<Route path="/:room" element={<MainLayout user={user} onLogout={logoutUser} />} />
				<Route path="*" element={<Navigate to="/open-zatsudan-v2" />} />
			</Routes>
		</BrowserRouter>
	);
}

createRoot(document.getElementById("root")!).render(<AppWrapper />);

