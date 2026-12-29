import { createRoot } from "react-dom/client";
import { usePartySocket } from "partysocket/react";
import React, { useState, useEffect, useRef } from "react";
import {
	BrowserRouter,
	Routes,
	Route,
	Navigate,
	useParams,
	useNavigate,
} from "react-router";
import { nanoid } from "nanoid";

import type { ChatMessage, Message } from "../shared";

type UserAccount = {
	id: string;
	nickname: string;
};

type RoomItem = {
	id: string;
	title: string;
	type: "open" | "private";
};

const DEFAULT_OPEN_CHATS: RoomItem[] = [
	{ id: "open-zatsudan", title: "みんなの雑談広場", type: "open" },
	{ id: "open-game", title: "ゲーム・趣味トーク", type: "open" },
	{ id: "open-soudan", title: "なんでも質問・相談室", type: "open" },
];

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
		setUser(null);
		localStorage.removeItem("chat_saved_account");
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

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError("");
		setLoading(true);

		try {
			const res = await fetch("/user-gate", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					action: isRegister ? "register" : "login",
					id,
					password,
					nickname,
				}),
			});
			const text = await res.text();
			let data: { ok?: boolean; user?: UserAccount; error?: string } = {};
			try {
				data = JSON.parse(text);
			} catch {
				setError(`通信エラー (ステータス ${res.status}): ${text.slice(0, 80)}`);
				setLoading(false);
				return;
			}

			if (!data.ok || !data.user) {
				setError(data.error || "エラーが発生しました");
			} else {
				onLogin(data.user);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			setError(`接続に失敗しました: ${msg}`);
		} finally {
			setLoading(false);
		}
	};

	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				height: "100dvh",
				backgroundColor: "#273246",
				fontFamily:
					'-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Meiryo", sans-serif',
				padding: "16px",
			}}
		>
			<div
				style={{
					width: "100%",
					maxWidth: "380px",
					backgroundColor: "#ffffff",
					borderRadius: "16px",
					padding: "28px 24px",
					boxShadow: "0 10px 30px rgba(0,0,0,0.3)",
				}}
			>
				<div
					style={{
						textAlign: "center",
						fontWeight: "bold",
						fontSize: "22px",
						color: "#06c755",
						marginBottom: "6px",
					}}
				>
					LINE風チャット
				</div>
				<div
					style={{
						textAlign: "center",
						fontSize: "13px",
						color: "#666",
						marginBottom: "20px",
					}}
				>
					{isRegister
						? "新しいアカウントを作成します"
						: "アカウントにログイン"}
				</div>

				{error && (
					<div
						style={{
							backgroundColor: "#ffecec",
							color: "#d93025",
							padding: "10px",
							borderRadius: "8px",
							fontSize: "12px",
							marginBottom: "14px",
							textAlign: "center",
							wordBreak: "break-word",
						}}
					>
						{error}
					</div>
				)}

				<form
					onSubmit={handleSubmit}
					style={{ display: "flex", flexDirection: "column", gap: "12px" }}
				>
					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}>
							ログインID（半角英数字）
						</label>
						<input
							type="text"
							required
							placeholder="例: taro123"
							value={id}
							onChange={(e) => setId(e.target.value)}
							style={{
								width: "100%",
								marginTop: "4px",
								marginBottom: 0,
								padding: "10px 12px",
								borderRadius: "8px",
								border: "1px solid #ccc",
								fontSize: "14px",
							}}
						/>
					</div>

					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}>
							パスワード
						</label>
						<input
							type="password"
							required
							placeholder="パスワードを入力"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							style={{
								width: "100%",
								marginTop: "4px",
								marginBottom: 0,
								padding: "10px 12px",
								borderRadius: "8px",
								border: "1px solid #ccc",
								fontSize: "14px",
							}}
						/>
					</div>

					{isRegister && (
						<div>
							<label
								style={{ fontSize: "12px", fontWeight: "bold", color: "#333" }}
							>
								チャットで表示する名前
							</label>
							<input
								type="text"
								required
								placeholder="例: たろう"
								value={nickname}
								onChange={(e) => setNickname(e.target.value)}
								style={{
									width: "100%",
									marginTop: "4px",
									marginBottom: 0,
									padding: "10px 12px",
									borderRadius: "8px",
									border: "1px solid #ccc",
									fontSize: "14px",
								}}
							/>
						</div>
					)}

					<button
						type="submit"
						disabled={loading}
						style={{
							marginTop: "6px",
							marginBottom: 0,
							backgroundColor: "#06c755",
							color: "#fff",
							border: "none",
							borderRadius: "8px",
							padding: "12px",
							fontWeight: "bold",
							fontSize: "15px",
							cursor: "pointer",
						}}
					>
						{loading
							? "処理中..."
							: isRegister
								? "アカウントを作成して開始"
								: "ログイン"}
					</button>
				</form>

				<div style={{ textAlign: "center", marginTop: "16px" }}>
					<button
						type="button"
						onClick={() => {
							setIsRegister(!isRegister);
							setError("");
						}}
						style={{
							background: "none",
							border: "none",
							color: "#273246",
							textDecoration: "underline",
							fontSize: "13px",
							cursor: "pointer",
							margin: 0,
						}}
					>
						{isRegister
							? "すでにアカウントをお持ちの方はこちら（ログイン）"
							: "初めての方はこちら（新規アカウント作成）"}
					</button>
				</div>
			</div>
		</div>
	);
}
function useRoomHistory(userId: string) {
	const storageKey = `chat_room_history_${userId}`;
	const [rooms, setRooms] = useState<RoomItem[]>(() => {
		try {
			const saved = localStorage.getItem(storageKey);
			if (saved) return JSON.parse(saved);
		} catch {}
		return DEFAULT_OPEN_CHATS;
	});

	useEffect(() => {
		fetch(`/room-sync?userId=${encodeURIComponent(userId)}`)
			.then((res) => res.json())
			.then((data: { rooms?: RoomItem[] }) => {
				if (data.rooms && data.rooms.length > 0) {
					setRooms((prev) => {
						const map = new Map<string, RoomItem>();
						[...data.rooms!, ...prev, ...DEFAULT_OPEN_CHATS].forEach((r) => {
							if (!map.has(r.id)) map.set(r.id, r);
						});
						const merged = Array.from(map.values());
						localStorage.setItem(storageKey, JSON.stringify(merged));
						return merged;
					});
				}
			})
			.catch(() => {});
	}, [userId]);

	const addRoom = (roomId: string, customTitle?: string) => {
		if (!roomId) return;
		const isOpen = roomId.startsWith("open-");
		const defaultObj = DEFAULT_OPEN_CHATS.find((d) => d.id === roomId);
		const title =
			customTitle ||
			defaultObj?.title ||
			(isOpen ? roomId.replace("open-", "") : decodeURIComponent(roomId));
		const type: "open" | "private" = isOpen ? "open" : "private";

		setRooms((prev) => {
			if (prev.some((r) => r.id === roomId)) return prev;
			const newRoom: RoomItem = { id: roomId, title, type };
			const updated = [newRoom, ...prev];
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});

		fetch("/room-sync", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ userId, roomId, title, type }),
		}).catch(() => {});
	};

	return { rooms, addRoom };
}

function MainLayout({
	user,
	onLogout,
}: {
	user: UserAccount;
	onLogout: () => void;
}) {
	const { rooms, addRoom } = useRoomHistory(user.id);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [copied, setCopied] = useState(false);
	const [targetUserId, setTargetUserId] = useState("");
	const { room } = useParams();
	const navigate = useNavigate();
	const messagesEndRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (room) {
			addRoom(room);
			setMessages([]);
		}
	}, [room]);

	const socket = usePartySocket({
		party: "chat",
		room: room || "open-zatsudan",
		onMessage: (evt) => {
			const message = JSON.parse(evt.data as string) as Message;
			if (message.type === "add") {
				setMessages((prev) => {
					const foundIndex = prev.findIndex((m) => m.id === message.id);
					if (foundIndex === -1) {
						return [
							...prev,
							{
								id: message.id,
								content: message.content,
								user: message.user,
								role: message.role,
							},
						];
					}
					return prev.map((m, idx) =>
						idx === foundIndex
							? {
									id: message.id,
									content: message.content,
									user: message.user,
									role: message.role,
								}
							: m,
					);
				});
			} else if (message.type === "update") {
				setMessages((prev) =>
					prev.map((m) =>
						m.id === message.id
							? {
									id: message.id,
									content: message.content,
									user: message.user,
									role: message.role,
								}
							: m,
					),
				);
			} else {
				setMessages(message.messages);
			}
		},
	});

	useEffect(() => {
		messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
	}, [messages]);

	const handleStartDirectChat = (e: React.FormEvent) => {
		e.preventDefault();
		const target = targetUserId.trim();
		if (!target) return;
		const pair = [user.id, target].sort().join("_");
		const dmRoomId = `dm-${encodeURIComponent(pair)}`;
		addRoom(dmRoomId, `${target} との個人チャット`);
		setTargetUserId("");
		navigate(`/${dmRoomId}`);
	};

	const copyInviteLink = () => {
		navigator.clipboard.writeText(window.location.href);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	const activeRoomObj = rooms.find((r) => r.id === room);
	const displayRoomName = activeRoomObj
		? activeRoomObj.title
		: room?.startsWith("open-")
			? room.replace("open-", "")
			: decodeURIComponent(room || "みんなの雑談広場");

	const mySenderLabel = `${user.nickname} (@${user.id})`;

	return (
		<div
			style={{
				display: "flex",
				height: "100dvh",
				maxWidth: "960px",
				margin: "0 auto",
				backgroundColor: "#7494c0",
				fontFamily:
					'-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Meiryo", sans-serif',
				boxShadow: "0 0 25px rgba(0,0,0,0.25)",
				overflow: "hidden",
			}}
		>
			<div
				style={{
					width: "280px",
					flexShrink: 0,
					backgroundColor: "#ffffff",
					borderRight: "1px solid #dcdcdc",
					display: "flex",
					flexDirection: "column",
					height: "100%",
				}}
			>
				<div
					style={{
						backgroundColor: "#273246",
						color: "#ffffff",
						padding: "12px 14px",
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
					}}
				>
					<div style={{ minWidth: 0 }}>
						<div
							style={{
								fontWeight: "bold",
								fontSize: "15px",
								whiteSpace: "nowrap",
								overflow: "hidden",
								textOverflow: "ellipsis",
							}}
						>
							{user.nickname}
						</div>
						<div style={{ fontSize: "11px", color: "#aab4c8" }}>
							ID: @{user.id}
						</div>
					</div>
					<button
						type="button"
						onClick={onLogout}
						style={{
							backgroundColor: "#3b4a66",
							color: "#fff",
							border: "none",
							borderRadius: "8px",
							padding: "4px 8px",
							fontSize: "11px",
							cursor: "pointer",
							margin: 0,
							flexShrink: 0,
						}}
					>
						ログアウト
					</button>
				</div>

				<div
					style={{
						padding: "10px",
						borderBottom: "1px solid #eee",
						backgroundColor: "#f8f9fa",
					}}
				>
					<form
						onSubmit={handleStartDirectChat}
						style={{ display: "flex", gap: "4px", marginBottom: "6px" }}
					>
						<input
							type="text"
							placeholder="相手のログインIDを入力..."
							value={targetUserId}
							onChange={(e) => setTargetUserId(e.target.value)}
							style={{
								flex: 1,
								margin: 0,
								padding: "4px 8px",
								borderRadius: "6px",
								border: "1px solid #ccc",
								fontSize: "12px",
								height: "30px",
							}}
						/>
						<button
							type="submit"
							style={{
								margin: 0,
								backgroundColor: "#06c755",
								color: "#fff",
								border: "none",
								borderRadius: "6px",
								padding: "0 10px",
								fontWeight: "bold",
								fontSize: "11px",
								cursor: "pointer",
								height: "30px",
							}}
						>
							トーク
						</button>
					</form>
					<button
						type="button"
						onClick={() => navigate(`/private-${nanoid(8)}`)}
						style={{
							width: "100%",
							margin: 0,
							backgroundColor: "#ffffff",
							color: "#273246",
							border: "1px solid #ccc",
							borderRadius: "6px",
							padding: "5px",
							fontWeight: "bold",
							fontSize: "11px",
							cursor: "pointer",
						}}
					>
						＋ 招待用グループ部屋を作る
					</button>
				</div>

				<div style={{ flex: 1, overflowY: "auto" }}>
					{rooms.map((item) => {
						const isSelected = room === item.id;
						return (
							<div
								key={item.id}
								onClick={() => navigate(`/${item.id}`)}
								style={{
									padding: "12px 14px",
									borderBottom: "1px solid #f0f0f0",
									backgroundColor: isSelected ? "#e8f3ff" : "#ffffff",
									cursor: "pointer",
									display: "flex",
									alignItems: "center",
									gap: "10px",
								}}
							>
								<div
									style={{
										width: "36px",
										height: "36px",
										borderRadius: "50%",
										backgroundColor:
											item.type === "open" ? "#06c755" : "#4a658a",
										color: "#fff",
										display: "flex",
										alignItems: "center",
										justifyContent: "center",
										fontWeight: "bold",
										fontSize: "14px",
										flexShrink: 0,
									}}
								>
									{item.type === "open" ? "#" : "🔒"}
								</div>
								<div style={{ minWidth: 0, flex: 1 }}>
									<div
										style={{
											fontWeight: "bold",
											fontSize: "13px",
											color: "#111",
											whiteSpace: "nowrap",
											overflow: "hidden",
											textOverflow: "ellipsis",
										}}
									>
										{item.title}
									</div>
									<div style={{ fontSize: "11px", color: "#888" }}>
										{item.type === "open" ? "オープンチャット" : "個人チャット"}
									</div>
								</div>
							</div>
						);
					})}
				</div>
			</div>

			<div
				style={{
					flex: 1,
					display: "flex",
					flexDirection: "column",
					minWidth: 0,
					backgroundColor: "#7494c0",
				}}
			>
				<div
					style={{
						backgroundColor: "#273246",
						color: "#ffffff",
						padding: "12px 16px",
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						flexShrink: 0,
						borderLeft: "1px solid #3a4863",
					}}
				>
					<div
						style={{
							fontWeight: "bold",
							fontSize: "15px",
							whiteSpace: "nowrap",
							overflow: "hidden",
							textOverflow: "ellipsis",
						}}
					>
						{displayRoomName}
					</div>

					<button
						type="button"
						onClick={copyInviteLink}
						style={{
							backgroundColor: copied ? "#06c755" : "#3b4a66",
							color: "#fff",
							border: "none",
							borderRadius: "12px",
							padding: "5px 12px",
							fontSize: "12px",
							cursor: "pointer",
							margin: 0,
							flexShrink: 0,
						}}
					>
						{copied ? "URLコピー完了！" : "招待URLをコピー"}
					</button>
				</div>

				<div
					style={{
						flex: 1,
						overflowY: "auto",
						padding: "16px",
						display: "flex",
						flexDirection: "column",
						gap: "12px",
					}}
				>
					{messages.map((message) => {
						const isMe = message.user === mySenderLabel;
						return (
							<div
					{messages.map((message) => {
						const isMe = message.user === mySenderLabel;
						return (
							<div
								key={message.id}
								style={{
									display: "flex",
									flexDirection: "column",
									alignItems: isMe ? "flex-end" : "flex-start",
								}}
							>
								{!isMe && (
									<div
										style={{
											fontSize: "11px",
											color: "#ffffff",
											marginBottom: "4px",
											marginLeft: "4px",
										}}
									>
										{message.user}
									</div>
								)}

								<div
									style={{
										backgroundColor: isMe ? "#8de055" : "#ffffff",
										color: "#111111",
										padding: "10px 14px",
										borderRadius: "18px",
										borderTopRightRadius: isMe ? "4px" : "18px",
										borderTopLeftRadius: isMe ? "18px" : "4px",
										maxWidth: "75%",
										wordBreak: "break-word",
										fontSize: "15px",
										lineHeight: "1.4",
										boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
									}}
								>
									{message.content}
								</div>
							</div>
						);
					})}
					<div ref={messagesEndRef} />
				</div>

				<form
					style={{
						backgroundColor: "#ffffff",
						padding: "10px 14px",
						display: "flex",
						alignItems: "center",
						gap: "8px",
						margin: 0,
						borderTop: "1px solid #ddd",
						flexShrink: 0,
					}}
					onSubmit={(e) => {
						e.preventDefault();
						const input = e.currentTarget.elements.namedItem(
							"content",
						) as HTMLInputElement;
						const text = input.value.trim();
						if (!text) return;

						const chatMessage: ChatMessage = {
							id: nanoid(8),
							content: text,
							user: mySenderLabel,
							role: "user",
						};
						setMessages((prev) => [...prev, chatMessage]);

						socket.send(
							JSON.stringify({
								type: "add",
								...chatMessage,
							} satisfies Message),
						);

						input.value = "";
					}}
				>
					<input
						type="text"
						name="content"
						placeholder="メッセージを入力..."
						autoComplete="off"
						style={{
							flex: 1,
							margin: 0,
							borderRadius: "20px",
							backgroundColor: "#f2f3f5",
							border: "none",
							padding: "8px 16px",
							fontSize: "15px",
							height: "40px",
						}}
					/>
					<button
						type="submit"
						style={{
							margin: 0,
							backgroundColor: "#06c755",
							color: "#ffffff",
							border: "none",
							borderRadius: "20px",
							padding: "0 18px",
							height: "40px",
							fontWeight: "bold",
							fontSize: "14px",
							cursor: "pointer",
							lineHeight: "40px",
						}}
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

	if (!user) {
		return <AuthScreen onLogin={loginUser} />;
	}

	return (
		<BrowserRouter>
			<Routes>
				<Route path="/" element={<Navigate to="/open-zatsudan" />} />
				<Route
					path="/:room"
					element={<MainLayout user={user} onLogout={logoutUser} />}
				/>
				<Route path="*" element={<Navigate to="/open-zatsudan" />} />
			</Routes>
		</BrowserRouter>
	);
}

createRoot(document.getElementById("root")!).render(<AppWrapper />);
