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

type ReplyInfo = { user: string; text: string };
type RichChatMessage = ChatMessage & {
	timestamp?: string;
	replyTo?: ReplyInfo;
	imageUrl?: string;
	expiresAt?: number;
};
type UserAccount = { id: string; nickname: string };
type RoomItem = { id: string; title: string; type: "open" | "private"; key?: string };

const TERMS_VERSION = "v1_2026";
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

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
		let binary = "";
		const chunk = 8192;
		for (let i = 0; i < combined.length; i += chunk) {
			binary += String.fromCharCode(...combined.subarray(i, i + chunk));
		}
		return "ENC:" + btoa(binary);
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

function compressImageFile(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const img = new Image();
			img.onload = () => {
				const maxW = 720;
				const scale = img.width > maxW ? maxW / img.width : 1;
				const canvas = document.createElement("canvas");
				canvas.width = Math.round(img.width * scale);
				canvas.height = Math.round(img.height * scale);
				const ctx = canvas.getContext("2d");
				if (!ctx) return reject(new Error("canvas error"));
				ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
				resolve(canvas.toDataURL("image/jpeg", 0.72));
			};
			img.onerror = reject;
			img.src = reader.result as string;
		};
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});
}

async function packEncryptedPayload(
	text: string,
	replyTo: ReplyInfo | null,
	imageUrl: string | undefined,
	secret: string,
): Promise<string> {
	if (!replyTo && !imageUrl) return encryptText(text, secret);
	const payload = JSON.stringify({ t: text, r: replyTo || undefined, img: imageUrl });
	return encryptText(payload, secret);
}

function unpackDecryptedPayload(plain: string): {
	text: string;
	replyTo?: ReplyInfo;
	imageUrl?: string;
} {
	if (plain.startsWith('{"t":')) {
		try {
			const parsed = JSON.parse(plain) as {
				t?: string;
				r?: ReplyInfo;
				img?: string;
			};
			if (typeof parsed.t === "string") {
				return { text: parsed.t, replyTo: parsed.r, imageUrl: parsed.img };
			}
		} catch {}
	}
	return { text: plain };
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
function TermsModal({ onAccept }: { onAccept: () => void }) {
	const [checked, setChecked] = useState(false);

	return (
		<div style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0, 0, 0, 0.88)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", zIndex: 9999, fontFamily: "sans-serif" }}>
			<div style={{ width: "100%", maxWidth: "460px", maxHeight: "85dvh", backgroundColor: "#181a20", border: "1px solid #333742", borderRadius: "16px", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 12px 35px rgba(0,0,0,0.7)", color: "#f5f5f5" }}>
				<div style={{ padding: "16px 18px", backgroundColor: "#111317", borderBottom: "1px solid #2c303a", fontWeight: "bold", fontSize: "16px", color: "#ffffff" }}>
					VaultChat 利用規約・プライバシーポリシー
				</div>
				<div style={{ padding: "16px 18px", overflowY: "auto", fontSize: "13px", lineHeight: "1.6", color: "#d0d4dc", display: "flex", flexDirection: "column", gap: "12px" }}>
					<div style={{ backgroundColor: "#242832", border: "1px solid #3a3f4d", padding: "10px 12px", borderRadius: "8px", fontSize: "12px", color: "#ffffff" }}>
						本サービスを安全にご利用いただくため、以下の内容をよくお読みのうえ、同意のチェックを入れてください。
					</div>
					<div>
						<div style={{ fontWeight: "bold", color: "#ffffff", marginBottom: "4px" }}>【第1条：本サービスについて】</div>
						<div>VaultChatは、利用者同士がリアルタイムにメッセージや画像を交換するためのプライベートチャットツールです。</div>
					</div>
					<div>
						<div style={{ fontWeight: "bold", color: "#ffffff", marginBottom: "4px" }}>【第2条：プライバシーと暗号化・自動消去】</div>
						<div>1. パスワードは端末内で暗号化（ハッシュ化）された後に送信・保存されるため、運営者を含む第三者が元のパスワードを知ることはできません。</div>
						<div>2. チャット内容や送信画像はエンドツーエンド暗号化（E2EE）により保護されており、暗号鍵を持たない運営者や第三者が内容を閲覧することはできません。</div>
						<div>3. すべてのメッセージと画像はプライバシー保護のため、送信から約2時間後に自動消去されます。</div>
					</div>
					<div>
						<div style={{ fontWeight: "bold", color: "#ffffff", marginBottom: "4px" }}>【第3条：禁止事項】</div>
						<div>利用者は以下の行為を行ってはなりません。</div>
						<div>・他者への誹謗中傷、嫌がらせ、プライバシー侵害行為</div>
						<div>・法令や公序良俗に違反する画像・文章の送信</div>
						<div>・他者へのなりすましや不正アクセス、サーバーに過度な負荷をかける行為</div>
					</div>
					<div>
						<div style={{ fontWeight: "bold", color: "#ffffff", marginBottom: "4px" }}>【第4条：免責事項】</div>
						<div>1. 運営者は、システム障害、メンテナンス、または2時間自動消去仕様によるデータ消失について一切の責任を負いません。</div>
						<div>2. パスワードや秘密部屋の暗号鍵付きURLを紛失した場合、暗号化の仕様上、運営者側での復旧はできません。</div>
					</div>
				</div>
				<div style={{ padding: "14px 18px", borderTop: "1px solid #2c303a", backgroundColor: "#111317", display: "flex", flexDirection: "column", gap: "12px" }}>
					<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: "bold", color: "#ffffff", cursor: "pointer", margin: 0 }}>
						<input
							type="checkbox"
							checked={checked}
							onChange={(e) => setChecked(e.target.checked)}
							style={{ width: "16px", height: "16px", margin: 0, cursor: "pointer" }}
						/>
						<span>利用規約とプライバシーポリシーに同意します</span>
					</label>
					<button
						type="button"
						disabled={!checked}
						onClick={onAccept}
						style={{
							width: "100%",
							backgroundColor: checked ? "#ffffff" : "#2f333d",
							color: checked ? "#111111" : "#777777",
							border: "none",
							borderRadius: "10px",
							padding: "11px",
							fontWeight: "bold",
							fontSize: "14px",
							cursor: checked ? "pointer" : "not-allowed",
							margin: 0,
						}}
					>
						{checked ? "同意してチャットを開始する" : "上のチェックを入れると進めます"}
					</button>
				</div>
			</div>
		</div>
	);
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

	const [hasAgreedTerms, setHasAgreedTerms] = useState<boolean>(() => {
		return localStorage.getItem("chat_terms_agreed") === TERMS_VERSION;
	});

	const acceptTerms = () => {
		localStorage.setItem("chat_terms_agreed", TERMS_VERSION);
		setHasAgreedTerms(true);
	};

	const loginUser = (account: UserAccount) => {
		setUser(account);
		localStorage.setItem("chat_saved_account", JSON.stringify(account));
	};

	const logoutUser = () => {
		localStorage.clear();
		setUser(null);
		setHasAgreedTerms(false);
	};

	return { user, loginUser, logoutUser, hasAgreedTerms, acceptTerms };
}

function AuthScreen({
	onLogin,
	hasAgreedTerms,
	onAcceptTerms,
}: {
	onLogin: (u: UserAccount) => void;
	hasAgreedTerms: boolean;
	onAcceptTerms: () => void;
}) {
	const [isRegister, setIsRegister] = useState(false);
	const [id, setId] = useState("");
	const [password, setPassword] = useState("");
	const [nickname, setNickname] = useState("");
	const [showTermsModal, setShowTermsModal] = useState(false);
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

		if (isRegister && !hasAgreedTerms) {
			setShowTermsModal(true);
			return;
		}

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
		<div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100dvh", backgroundColor: "#0f1115", fontFamily: "sans-serif", padding: "16px" }}>
			{showTermsModal && (
				<TermsModal
					onAccept={() => {
						onAcceptTerms();
						setShowTermsModal(false);
					}}
				/>
			)}

			<div style={{ width: "100%", maxWidth: "380px", backgroundColor: "#181a20", border: "1px solid #2c303a", borderRadius: "16px", padding: "28px 24px", boxShadow: "0 10px 30px rgba(0,0,0,0.6)" }}>
				<div style={{ textAlign: "center", fontWeight: "bold", fontSize: "24px", color: "#ffffff", letterSpacing: "1px", marginBottom: "6px" }}>
					VaultChat
				</div>
				<div style={{ textAlign: "center", fontSize: "13px", color: "#9aa0ac", marginBottom: "20px" }}>
					{isRegister ? "新規アカウント作成（E2EE完全暗号化）" : "アカウントにログイン"}
				</div>

				{error && (
					<div style={{ backgroundColor: "#2d1a1e", border: "1px solid #6e2b35", color: "#ff8a96", padding: "10px", borderRadius: "8px", fontSize: "12px", marginBottom: "14px", textAlign: "center" }}>
						{error}
					</div>
				)}

				<form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#d0d4dc" }}>ログインID（半角英数字）</label>
						<input
							type="text"
							required
							placeholder="例: taro123"
							value={id}
							onChange={(e) => setId(e.target.value)}
							style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #3a3f4d", backgroundColor: "#262932", color: "#ffffff", fontSize: "16px" }}
						/>
					</div>

					<div>
						<label style={{ fontSize: "12px", fontWeight: "bold", color: "#d0d4dc" }}>パスワード</label>
						<input
							type="password"
							required
							placeholder="パスワードを入力"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #3a3f4d", backgroundColor: "#262932", color: "#ffffff", fontSize: "16px" }}
						/>
					</div>

					{isRegister && (
						<>
							<div>
								<label style={{ fontSize: "12px", fontWeight: "bold", color: "#d0d4dc" }}>チャットで表示する名前</label>
								<input
									type="text"
									required
									placeholder="例: たろう"
									value={nickname}
									onChange={(e) => setNickname(e.target.value)}
									style={{ width: "100%", marginTop: "4px", marginBottom: 0, padding: "10px 12px", borderRadius: "8px", border: "1px solid #3a3f4d", backgroundColor: "#262932", color: "#ffffff", fontSize: "16px" }}
								/>
							</div>

							<div style={{ backgroundColor: "#22252e", border: "1px solid #353945", borderRadius: "8px", padding: "10px 12px", fontSize: "12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<span style={{ color: hasAgreedTerms ? "#ffffff" : "#9aa0ac", fontWeight: "bold" }}>
									{hasAgreedTerms ? "✓ 利用規約に同意済み" : "利用規約への同意が必要です"}
								</span>
								<button
									type="button"
									onClick={() => setShowTermsModal(true)}
									style={{ backgroundColor: "#ffffff", color: "#111111", border: "none", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", fontWeight: "bold", cursor: "pointer", margin: 0 }}
								>
									確認する
								</button>
							</div>
						</>
					)}

					<button
						type="submit"
						disabled={loading || (isRegister && !hasAgreedTerms)}
						style={{
							marginTop: "6px",
							marginBottom: 0,
							backgroundColor: loading || (isRegister && !hasAgreedTerms) ? "#2f333d" : "#ffffff",
							color: loading || (isRegister && !hasAgreedTerms) ? "#777777" : "#111111",
							border: "none",
							borderRadius: "8px",
							padding: "12px",
							fontWeight: "bold",
							fontSize: "15px",
							cursor: loading || (isRegister && !hasAgreedTerms) ? "not-allowed" : "pointer",
						}}
					>
						{loading
							? "接続中..."
							: isRegister
								? hasAgreedTerms
									? "アカウントを作成して開始"
									: "上の「確認する」から規約に同意してください"
								: "ログイン"}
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
						style={{ background: "none", border: "none", color: "#b0b6c2", textDecoration: "underline", fontSize: "13px", cursor: "pointer", margin: 0 }}
					>
						{isRegister ? "すでにアカウントをお持ちの方はこちら（ログイン）" : "初めての方はこちら（新規アカウント作成）"}
					</button>
				</div>
			</div>
		</div>
	);
}
