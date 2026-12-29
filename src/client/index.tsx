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

function useRoomHistory() {
	const [rooms, setRooms] = useState<RoomItem[]>(() => {
		try {
			const saved = localStorage.getItem("chat_room_history");
			if (saved) return JSON.parse(saved);
		} catch {}
		return DEFAULT_OPEN_CHATS;
	});

	const addRoom = (roomId: string) => {
		if (!roomId) return;
		setRooms((prev) => {
			if (prev.some((r) => r.id === roomId)) return prev;
			const isOpen = roomId.startsWith("open-");
			const newRoom: RoomItem = {
				id: roomId,
				title: isOpen
					? roomId.replace("open-", "")
					: decodeURIComponent(roomId),
				type: isOpen ? "open" : "private",
			};
			const updated = [newRoom, ...prev];
			localStorage.setItem("chat_room_history", JSON.stringify(updated));
			return updated;
		});
	};

	return { rooms, addRoom };
}

function Sidebar({
	name,
	setName,
	rooms,
	currentRoom,
	onSelectRoom,
}: {
	name: string;
	setName: (n: string) => void;
	rooms: RoomItem[];
	currentRoom?: string;
	onSelectRoom: (id: string) => void;
}) {
	const [secretRoom, setSecretRoom] = useState("");

	const handleJoinPrivate = (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = secretRoom.trim();
		if (!trimmed) return;
		setSecretRoom("");
		onSelectRoom(encodeURIComponent(trimmed));
	};

	return (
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
			{/* サイドバー上部（プロフィール） */}
			<div
				style={{
					backgroundColor: "#273246",
					color: "#ffffff",
					padding: "12px 14px",
					display: "flex",
					flexDirection: "column",
					gap: "8px",
				}}
			>
				<div style={{ fontWeight: "bold", fontSize: "16px" }}>トーク一覧</div>
				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<span style={{ fontSize: "11px", color: "#ccc" }}>名前:</span>
					<input
						type="text"
						value={name}
						onChange={(e) => setName(e.target.value)}
						style={{
							flex: 1,
							padding: "4px 8px",
							borderRadius: "10px",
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

			{/* 個人部屋の作成・合言葉入力 */}
			<div
				style={{
					padding: "10px",
					borderBottom: "1px solid #eee",
					backgroundColor: "#f8f9fa",
				}}
			>
				<form
					onSubmit={handleJoinPrivate}
					style={{ display: "flex", gap: "4px", marginBottom: "6px" }}
				>
					<input
						type="text"
						placeholder="合言葉で個人部屋へ..."
						value={secretRoom}
						onChange={(e) => setSecretRoom(e.target.value)}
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
						入室
					</button>
				</form>
				<button
					type="button"
					onClick={() => onSelectRoom(`private-${nanoid(8)}`)}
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
					＋ 新しい個人チャットを作る
				</button>
			</div>

			{/* トークルーム一覧リスト */}
			<div style={{ flex: 1, overflowY: "auto" }}>
				{rooms.map((item) => {
					const isSelected = currentRoom === item.id;
					return (
						<div
							key={item.id}
							onClick={() => onSelectRoom(item.id)}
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
									backgroundColor: item.type === "open" ? "#06c755" : "#4a658a",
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
	);
}

function MainLayout() {
	const [name, setName] = useUserName();
	const { rooms, addRoom } = useRoomHistory();
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [copied, setCopied] = useState(false);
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
			{/* 左側：トーク一覧サイドバー */}
			<Sidebar
				name={name}
				setName={setName}
				rooms={rooms}
				currentRoom={room}
				onSelectRoom={(id) => navigate(`/${id}`)}
			/>

			{/* 右側：メインのトーク画面 */}
			<div
				style={{
					flex: 1,
					display: "flex",
					flexDirection: "column",
					minWidth: 0,
					backgroundColor: "#7494c0",
				}}
			>
				{/* トークヘッダー */}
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

				{/* メッセージ一覧エリア */}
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

				{/* 画面下の入力フォーム */}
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
		</div>
	);
}

createRoot(document.getElementById("root")!).render(
	<BrowserRouter>
		<Routes>
			<Route path="/" element={<Navigate to="/open-zatsudan" />} />
			<Route path="/:room" element={<MainLayout />} />
			<Route path="*" element={<Navigate to="/open-zatsudan" />} />
		</Routes>
	</BrowserRouter>,
);
