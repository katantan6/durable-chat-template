import { createRoot } from "react-dom/client";
import { usePartySocket } from "partysocket/react";
import React, { useState, useEffect, useRef } from "react";
import {
	BrowserRouter,
	Routes,
	Route,
	Navigate,
	useParams,
} from "react-router";
import { nanoid } from "nanoid";

import { names, type ChatMessage, type Message } from "../shared";

function App() {
	const [name, setName] = useState(
		() => names[Math.floor(Math.random() * names.length)],
	);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const { room } = useParams();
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

	// 新しいメッセージが来たら自動で一番下までスクロール
	useEffect(() => {
		messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
	}, [messages]);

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
			{/* ヘッダー（トークルーム上部） */}
			<div
				style={{
					backgroundColor: "#273246",
					color: "#ffffff",
					padding: "12px 16px",
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexShrink: 0,
				}}
			>
				<div style={{ fontWeight: "bold", fontSize: "16px" }}>
					トークルーム ({room?.slice(0, 6)})
				</div>
				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<span style={{ fontSize: "12px", color: "#ccc" }}>名前:</span>
					<input
						type="text"
						value={name}
						onChange={(e) => setName(e.target.value)}
						style={{
							width: "100px",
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
							{/* 相手の名前（自分以外のときだけ表示） */}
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

							{/* メッセージ吹き出し */}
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

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
createRoot(document.getElementById("root")!).render(
	<BrowserRouter>
		<Routes>
			<Route path="/" element={<Navigate to={`/${nanoid()}`} />} />
			<Route path="/:room" element={<App />} />
			<Route path="*" element={<Navigate to="/" />} />
		</Routes>
	</BrowserRouter>,
);
