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

import { names, type ChatMessage, type Message } from "../shared";

function useUserName() {
	const [name, setName] = useState(() => {
		const saved = localStorage.getItem("chat_user_name");
		if (saved) return saved;
		return names[Math.floor(Math.random() * names.length)];
	});

	const updateName = (newName: string) => {
		setName(newName);
		localStorage.setItem("chat_user_name", newName);
	};

	return [name, updateName] as const;
}

function Home() {
	const [name, setName] = useUserName();
	const [secretRoom, setSecretRoom] = useState("");
	const navigate = useNavigate();

	const openChats = [
		{ id: "open-zatsudan", title: "みんなの雑談広場", desc: "誰でも自由におしゃべり！" },
		{ id: "open-game", title: "ゲーム・趣味トーク", desc: "好きなゲームやアニメの話" },
		{ id: "open-soudan", title: "なんでも質問・相談室", desc: "ちょっとした疑問を聞こう" },
	];

	const handleJoinPrivate = (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = secretRoom.trim();
		if (!trimmed) return;
		navigate(`/${encodeURIComponent(trimmed)}`);
	};

	const handleCreateRandomPrivate = () => {
		navigate(`/private-${nanoid(10)}`);
	};

	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				height: "100dvh",
				maxWidth: "600px",
				margin: "0 auto",
				backgroundColor: "#f5f6f8",
				fontFamily:
					'-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Meiryo", sans-serif',
				boxShadow: "0 0 20px rgba(0,0,0,0.15)",
			}}
		>
			<div
				style={{
					backgroundColor: "#273246",
					color: "#ffffff",
					padding: "14px 16px",
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
				}}
			>
				<div style={{ fontWeight: "bold", fontSize: "18px" }}>ホーム</div>
				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<span style={{ fontSize: "12px", color: "#ccc" }}>自分の名前:</span>
					<input
						type="text"
						value={name}
						onChange={(e) => setName(e.target.value)}
						style={{
							width: "110px",
							padding: "4px 8px",
							borderRadius: "12px",
							border: "none",
							fontSize: "12px",
							margin: 0,
							height: "28px",
							backgroundColor: "#ffffff",
							color: "#333",
						}}
					/>
				</div>
			</div>

			<div style={{ flex: 1, overflowY: "auto", padding: "16px" }}>
				<div
					style={{
						backgroundColor: "#ffffff",
						borderRadius: "12px",
						padding: "16px",
						marginBottom: "20px",
						boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
					}}
				>
					<div
						style={{
							fontWeight: "bold",
							fontSize: "15px",
							color: "#273246",
							marginBottom: "8px",
						}}
					>
						🔒 個人チャット（1対1・グループ）
					</div>
					<p style={{ fontSize: "12px", color: "#666", margin: "0 0 12px 0" }}>
						同じ「合言葉」を入れた人同士、または専用URLを送った相手とだけ話せます。
					</p>

					<form
						onSubmit={handleJoinPrivate}
						style={{ display: "flex", gap: "8px", marginBottom: "10px" }}
					>
						<input
							type="text"
							placeholder="合言葉を入力 (例: himitsu123)"
							value={secretRoom}
							onChange={(e) => setSecretRoom(e.target.value)}
							style={{
								flex: 1,
								margin: 0,
								padding: "8px 12px",
								borderRadius: "8px",
								border: "1px solid #ddd",
								fontSize: "14px",
								height: "38px",
							}}
						/>
						<button
							type="submit"
							style={{
								margin: 0,
								backgroundColor: "#06c755",
								color: "#fff",
								border: "none",
								borderRadius: "8px",
								padding: "0 16px",
								fontWeight: "bold",
								fontSize: "13px",
								cursor: "pointer",
								height: "38px",
							}}
						>
							入室
						</button>
					</form>

					<button
						type="button"
						onClick={handleCreateRandomPrivate}
						style={{
							width: "100%",
							margin: 0,
							backgroundColor: "#eef2f6",
							color: "#273246",
							border: "1px solid #d0d7de",
							borderRadius: "8px",
							padding: "8px",
							fontWeight: "bold",
							fontSize: "13px",
							cursor: "pointer",
						}}
					>
						＋ 鍵付きの個人部屋を新しく作る
					</button>
				</div>

				<div
					style={{
						backgroundColor: "#ffffff",
						borderRadius: "12px",
						padding: "16px",
						boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
					}}
				>
					<div
						style={{
							fontWeight: "bold",
							fontSize: "15px",
							color: "#273246",
							marginBottom: "12px",
						}}
					>
						🌐 オープンチャット（誰でも参加OK）
					</div>

					<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
						{openChats.map((chat) => (
							<div
								key={chat.id}
								onClick={() => navigate(`/${chat.id}`)}
								style={{
									padding: "12px",
									borderRadius: "10px",
									border: "1px solid #eee",
									backgroundColor: "#fafafa",
									cursor: "pointer",
									display: "flex",
									justifyContent: "space-between",
									alignItems: "center",
								}}
							>
								<div>
									<div
										style={{
											fontWeight: "bold",
											fontSize: "14px",
											color: "#111",
										}}
									>
										# {chat.title}
									</div>
									<div style={{ fontSize: "12px", color: "#666", marginTop: "2px" }}>
										{chat.desc}
									</div>
								</div>
								<div style={{ color: "#06c755", fontWeight: "bold", fontSize: "13px" }}>
									参加 ＞
								</div>
							</div>
						))}
					</div>
				</div>
			</div>
		</div>
	);
}
function ChatRoom() {
	const [name, setName] = useUserName();
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [copied, setCopied] = useState(false);
	const { room } = useParams();
	const navigate = useNavigate();
	const messagesEndRef = useRef<HTMLDivElement>(null);

	const socket = usePartySocket({
		party: "chat",
		room,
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

	const copyInviteLink = () => {
		navigator.clipboard.writeText(window.location.href);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	const displayRoomName = room?.startsWith("open-")
		? `オプチャ: ${room.replace("open-", "")}`
		: `個人部屋: ${decodeURIComponent(room || "")}`;

	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				height: "100dvh",
				maxWidth: "600px",
				margin: "0 auto",
				backgroundColor: "#7494c0",
				fontFamily:
					'-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Meiryo", sans-serif',
				boxShadow: "0 0 20px rgba(0,0,0,0.15)",
			}}
		>
			<div
				style={{
					backgroundColor: "#273246",
					color: "#ffffff",
					padding: "10px 12px",
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexShrink: 0,
					gap: "8px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
					<button
						type="button"
						onClick={() => navigate("/")}
						style={{
							background: "none",
							border: "none",
							color: "#fff",
							fontSize: "18px",
							cursor: "pointer",
							padding: "0 4px",
							margin: 0,
						}}
						title="ホームに戻る"
					>
						＜
					</button>
					<div
						style={{
							fontWeight: "bold",
							fontSize: "14px",
							whiteSpace: "nowrap",
							overflow: "hidden",
							textOverflow: "ellipsis",
						}}
					>
						{displayRoomName}
					</div>
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
					<button
						type="button"
						onClick={copyInviteLink}
						style={{
							backgroundColor: copied ? "#06c755" : "#3b4a66",
							color: "#fff",
							border: "none",
							borderRadius: "12px",
							padding: "4px 10px",
							fontSize: "11px",
							cursor: "pointer",
							margin: 0,
							height: "26px",
						}}
					>
						{copied ? "コピー完了！" : "招待URL"}
					</button>
					<input
						type="text"
						value={name}
						onChange={(e) => setName(e.target.value)}
						style={{
							width: "85px",
							padding: "4px 8px",
							borderRadius: "12px",
							border: "none",
							fontSize: "12px",
							margin: 0,
							height: "26px",
							backgroundColor: "#ffffff",
							color: "#333",
						}}
					/>
				</div>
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
					const isMe = message.user === name;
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
					padding: "10px 12px",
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
						user: name,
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
	);
}

createRoot(document.getElementById("root")!).render(
	<BrowserRouter>
		<Routes>
			<Route path="/" element={<Home />} />
			<Route path="/:room" element={<ChatRoom />} />
			<Route path="*" element={<Navigate to="/" />} />
		</Routes>
	</BrowserRouter>,
);
