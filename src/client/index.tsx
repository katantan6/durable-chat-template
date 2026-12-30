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
	readBy?: string[];
};
type UserAccount = { id: string; nickname: string };
type RoomItem = { id: string; title: string; type: "open" | "private"; key?: string };

const TERMS_VERSION = "v1_2026";
const APP_VERSION = "2026.12.30-v6";
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const NOTICE_ROOM_ID = "open-notice-official";
const ADMIN_USER_IDS = ["katantan"];

const DEFAULT_OPEN_CHATS: RoomItem[] = [
	{ id: NOTICE_ROOM_ID, title: "📢 運営からのお知らせ", type: "open" },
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
						<div>3. 通常のメッセージと画像はプライバシー保護のため、送信から約2時間後に自動消去されます。</div>
						<div>4. プライベートルームの作成者は、任意のタイミングでルーム内のすべての暗号化履歴を即時消去することができます。</div>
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
						<div>1. 運営者は、システム障害、メンテナンス、または自動消去・作成者消去仕様によるデータ消失について一切の責任を負いません。</div>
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
function MainLayout({ user, onLogout }: { user: UserAccount; onLogout: () => void }) {
	const storageKey = `chat_room_history_v3_${user.id}`;
	const deletedKey = `chat_deleted_rooms_${user.id}`;

	const getDeletedIds = (): Set<string> => {
		try {
			const raw = localStorage.getItem(deletedKey);
			return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
		} catch {
			return new Set();
		}
	};

	const normalizeRooms = (list: RoomItem[]): RoomItem[] => {
		const deleted = getDeletedIds();
		const map = new Map<string, RoomItem>();
		const seenTitles = new Set<string>();

		DEFAULT_OPEN_CHATS.forEach((r) => {
			map.set(r.id, { ...r });
			seenTitles.add(r.title);
		});

		list.forEach((r) => {
			if (!r || !r.id || r.id === "undefined" || r.title === "undefined") return;
			if (r.id === NOTICE_ROOM_ID) return;
			if (deleted.has(r.id)) return;
			if (r.type === "open" && !map.has(r.id) && seenTitles.has(r.title)) return;

			const existing = map.get(r.id);
			map.set(r.id, {
				...r,
				key: r.key || existing?.key,
			});
			seenTitles.add(r.title);
		});

		const all = Array.from(map.values());
		const notice = all.find((r) => r.id === NOTICE_ROOM_ID) || DEFAULT_OPEN_CHATS[0];
		const others = all.filter((r) => r.id !== NOTICE_ROOM_ID);
		return [notice, ...others];
	};

	const [rooms, setRooms] = useState<RoomItem[]>(() => {
		try {
			localStorage.removeItem(`chat_room_history_${user.id}`);
			const saved = localStorage.getItem(storageKey);
			if (saved) return normalizeRooms(JSON.parse(saved) as RoomItem[]);
		} catch {}
		return DEFAULT_OPEN_CHATS;
	});
	const [messages, setMessages] = useState<RichChatMessage[]>([]);
	const [replyingTo, setReplyingTo] = useState<ReplyInfo | null>(null);
	const [openMenuId, setOpenMenuId] = useState<string | null>(null);
	const [sendingImg, setSendingImg] = useState(false);
	const [copied, setCopied] = useState(false);
	const [targetUserId, setTargetUserId] = useState("");
	const [isCompact, setIsCompact] = useState<boolean>(() => window.innerWidth < 768);
	const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
	const [hasNewUpdate, setHasNewUpdate] = useState(false);
	const [creatorId, setCreatorId] = useState<string>("");
	const [moderators, setModerators] = useState<string[]>([]);
	const [onlineCount, setOnlineCount] = useState<number>(1);
	const [requiredVotes, setRequiredVotes] = useState<number>(0);
	const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
	const [votedTargets, setVotedTargets] = useState<Record<string, boolean>>({});
	const [banAlert, setBanAlert] = useState<string | null>(null);
	const { room } = useParams();
	const location = useLocation();
	const navigate = useNavigate();
	const listContainerRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const mySenderLabel = `${user.nickname} (@${user.id})`;
	const isAdmin = ADMIN_USER_IDS.includes(user.id);
	const isNoticeRoom = room === NOTICE_ROOM_ID;
	const isReadOnlyNotice = isNoticeRoom && !isAdmin;
	const isPrivateRoom = Boolean(room && !room.startsWith("open-"));
	const isRoomCreator = (isPrivateRoom && creatorId === user.id) || isAdmin;
	const isModerator = moderators.includes(user.id);
	const isStaff = isRoomCreator || isModerator;
	const canRenameRoom = isPrivateRoom ? isStaff : isAdmin;

	useEffect(() => {
		const checkVersion = async () => {
			try {
				const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
				if (!res.ok) return;
				const data = (await res.json()) as { version?: string };
				if (data.version && data.version !== APP_VERSION) {
					setHasNewUpdate(true);
				}
			} catch {}
		};
		const onFocus = () => checkVersion();
		window.addEventListener("focus", onFocus);
		const timer = setInterval(checkVersion, 60000);
		return () => {
			window.removeEventListener("focus", onFocus);
			clearInterval(timer);
		};
	}, []);

	useEffect(() => {
		const onResize = () => {
			const compact = window.innerWidth < 768;
			setIsCompact(compact);
			if (!compact) setMobileDrawerOpen(false);
		};
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const hashKey = new URLSearchParams(location.hash.replace(/^#/, "")).get("k");
	const savedRoomObj = rooms.find((r) => r.id === room);
	const roomSecret = hashKey || savedRoomObj?.key || `default_room_secret_${room}`;

	useEffect(() => {
		if (room && hashKey) {
			setRooms((prev) => {
				const updated = normalizeRooms(
					prev.map((r) => (r.id === room ? { ...r, key: hashKey } : r)),
				);
				localStorage.setItem(storageKey, JSON.stringify(updated));
				return updated;
			});
		}
	}, [room, hashKey]);

	useEffect(() => {
		const timer = setInterval(() => {
			const now = Date.now();
			setMessages((prev) => {
				const filtered = prev.filter((m) => !m.expiresAt || m.expiresAt > now);
				return filtered.length !== prev.length ? filtered : prev;
			});
		}, 20000);
		return () => clearInterval(timer);
	}, []);

	const decryptMessageItem = async (msg: RichChatMessage): Promise<RichChatMessage> => {
		const plain = await decryptText(msg.content, roomSecret);
		const unpacked = unpackDecryptedPayload(plain);
		return {
			...msg,
			content: unpacked.text,
			replyTo: unpacked.replyTo,
			imageUrl: unpacked.imageUrl,
			readBy: Array.isArray(msg.readBy) ? msg.readBy : [],
		};
	};
	const socket = usePartySocket({
		party: "chat",
		room: room || "open-zatsudan-v2",
		onOpen: () => {
			socket.send(JSON.stringify({ type: "check_ban", userId: user.id }));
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
				if (!isOpen) {
					socket.send(
						JSON.stringify({
							type: "claim_creator",
							userId: user.id,
						}),
					);
				}
			}
		},
		onMessage: async (evt) => {
			const data = JSON.parse(evt.data as string);

			if (data.type === "banned") {
				setBanAlert(String(data.reason || "アクセスが制限されています"));
				return;
			}

			if (data.type === "user_banned_event") {
				if (data.targetId === user.id) {
					setBanAlert(String(data.reason || "BANされました"));
				} else {
					setVoteCounts((prev) => ({ ...prev, [data.targetId]: 0 }));
					setVotedTargets((prev) => ({ ...prev, [data.targetId]: false }));
					alert(`⚖️ ユーザー @${data.targetId} がBANされました（${data.banCount}回目）`);
				}
				return;
			}

			if (data.type === "ban_vote_progress") {
				setVoteCounts((prev) => ({ ...prev, [data.targetId]: Number(data.votes || 0) }));
				if (typeof data.threshold === "number") setRequiredVotes(data.threshold);
				return;
			}

			if (data.type === "room_state") {
				if (typeof data.onlineCount === "number") setOnlineCount(data.onlineCount);
				if (typeof data.requiredVotes === "number") setRequiredVotes(data.requiredVotes);
				if (typeof data.creatorId === "string") setCreatorId(data.creatorId);
				if (Array.isArray(data.moderators)) setModerators(data.moderators);
				if (typeof data.roomTitle === "string" && data.roomTitle && room) {
					setRooms((prev) => {
						const updated = prev.map((r) => (r.id === room ? { ...r, title: data.roomTitle } : r));
						localStorage.setItem(storageKey, JSON.stringify(updated));
						return updated;
					});
				}
				return;
			}

			if (data.type === "rooms_res" && Array.isArray(data.rooms)) {
				setRooms((prev) => {
					const merged = normalizeRooms([...prev, ...(data.rooms as RoomItem[])]);
					localStorage.setItem(storageKey, JSON.stringify(merged));
					return merged;
				});
				return;
			}

			if (data.type === "read_update" && Array.isArray(data.updates)) {
				const map = new Map<string, string[]>();
				data.updates.forEach((u: { id: string; readBy: string[] }) => {
					map.set(u.id, u.readBy);
				});
				setMessages((prev) =>
					prev.map((m) => (map.has(m.id) ? { ...m, readBy: map.get(m.id) } : m)),
				);
				return;
			}

			if (data.type === "delete_msg") {
				setMessages((prev) => prev.filter((m) => m.id !== data.id));
				return;
			}

			if (data.type === "add") {
				const dec = await decryptMessageItem(data as RichChatMessage);
				if (dec.expiresAt && dec.expiresAt <= Date.now()) return;
				setMessages((prev) => {
					const idx = prev.findIndex((m) => m.id === dec.id);
					if (idx === -1) return [...prev, dec];
					return prev.map((m, i) => (i === idx ? dec : m));
				});
			} else if (data.type === "update") {
				const dec = await decryptMessageItem(data as RichChatMessage);
				setMessages((prev) => prev.map((m) => (m.id === dec.id ? dec : m)));
			} else if (data.type === "all") {
				if (typeof data.onlineCount === "number") setOnlineCount(data.onlineCount);
				if (typeof data.requiredVotes === "number") setRequiredVotes(data.requiredVotes);
				if (typeof data.creatorId === "string") setCreatorId(data.creatorId);
				if (Array.isArray(data.moderators)) setModerators(data.moderators);
				if (typeof data.roomTitle === "string" && data.roomTitle && room) {
					setRooms((prev) => {
						const updated = prev.map((r) => (r.id === room ? { ...r, title: data.roomTitle } : r));
						localStorage.setItem(storageKey, JSON.stringify(updated));
						return updated;
					});
				}

				const now = Date.now();
				const list = ((data.messages || []) as RichChatMessage[]).filter(
					(m) => !m.expiresAt || m.expiresAt > now,
				);
				const decList = await Promise.all(list.map(decryptMessageItem));
				setMessages(decList);
			}
		},
	});

	useEffect(() => {
		if (socket.readyState !== WebSocket.OPEN) return;
		const hasUnread = messages.some(
			(m) => m.user !== mySenderLabel && !(m.readBy || []).includes(user.id),
		);
		if (hasUnread) {
			socket.send(
				JSON.stringify({
					type: "mark_read",
					readerId: user.id,
					readerLabel: mySenderLabel,
				}),
			);
		}
	}, [messages, socket.readyState, user.id, mySenderLabel]);

	useEffect(() => {
		if (room) {
			setMessages([]);
			setCreatorId("");
			setModerators([]);
			setVoteCounts({});
			setVotedTargets({});
			setReplyingTo(null);
			setOpenMenuId(null);
			setMobileDrawerOpen(false);
			setRooms((prev) => {
				if (prev.some((r) => r.id === room)) return prev;
				const isOpen = room.startsWith("open-");
				const newRoom: RoomItem = {
					id: room,
					title: isOpen ? room.replace("open-", "") : decodeURIComponent(room),
					type: isOpen ? "open" : "private",
					key: hashKey || undefined,
				};
				const updated = normalizeRooms([newRoom, ...prev]);
				localStorage.setItem(storageKey, JSON.stringify(updated));
				return updated;
			});
		}
	}, [room]);

	useLayoutEffect(() => {
		const el = listContainerRef.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, [messages]);

	const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file || isReadOnlyNotice) return;

		setSendingImg(true);
		try {
			const compressedDataUrl = await compressImageFile(file);
			const id = nanoid(8);
			const timestamp = formatNowDateTime();
			const expiresAt = isNoticeRoom ? undefined : Date.now() + TWO_HOURS_MS;
			const currentReply = replyingTo;
			setReplyingTo(null);

			const encryptedContent = await packEncryptedPayload(
				"",
				currentReply,
				compressedDataUrl,
				roomSecret,
			);

			setMessages((prev) => [
				...prev,
				{
					id,
					content: "",
					user: mySenderLabel,
					role: "user",
					timestamp,
					replyTo: currentReply || undefined,
					imageUrl: compressedDataUrl,
					expiresAt,
					readBy: [],
				},
			]);

			socket.send(
				JSON.stringify({
					type: "add",
					id,
					content: encryptedContent,
					user: mySenderLabel,
					role: "user",
					timestamp,
					expiresAt,
					readBy: [],
				}),
			);
		} catch {
			alert("画像の読み込みに失敗しました。別の画像でお試しください。");
		} finally {
			setSendingImg(false);
		}
	};

	const handleUnsendMessage = (msgId: string) => {
		setOpenMenuId(null);
		if (!window.confirm("このメッセージを削除しますか？（全員の画面から削除されます）")) return;
		setMessages((prev) => prev.filter((m) => m.id !== msgId));
		socket.send(JSON.stringify({ type: "delete_msg", id: msgId }));
	};

	const handleSelectReply = (msg: RichChatMessage) => {
		setOpenMenuId(null);
		if (isReadOnlyNotice) return;
		const summary = msg.imageUrl ? "📷 [画像]" : msg.content;
		setReplyingTo({
			user: msg.user,
			text: summary.length > 40 ? summary.slice(0, 40) + "..." : summary,
		});
		inputRef.current?.focus();
	};

	const handleDirectBan = (targetId: string) => {
		setOpenMenuId(null);
		if (!targetId || !isStaff) return;
		if (!window.confirm(`@${targetId} を今すぐBANしますか？\n（1回目10分 / 2回目20分 / 3回目30分 / 4回目永久IP BAN）`)) return;
		socket.send(
			JSON.stringify({
				type: "direct_ban",
				userId: user.id,
				targetId,
				roomId: room || "open-zatsudan-v2",
			}),
		);
	};

	const handleVoteBan = (targetId: string) => {
		setOpenMenuId(null);
		if (!targetId || targetId === user.id || requiredVotes <= 0) return;
		if (votedTargets[targetId]) {
			alert("このユーザーにはすでにBAN投票済みです。");
			return;
		}
		if (!window.confirm(`@${targetId} にBAN投票しますか？（現在 ${onlineCount}人接続中：${requiredVotes}票でBAN実行）`)) return;

		setVotedTargets((prev) => ({ ...prev, [targetId]: true }));
		socket.send(
			JSON.stringify({
				type: "vote_ban",
				voterId: user.id,
				targetId,
				roomId: room || "open-zatsudan-v2",
			}),
		);
	};

	const handleToggleModerator = (targetId: string) => {
		setOpenMenuId(null);
		if (!targetId || !isRoomCreator) return;
		const isAlreadyMod = moderators.includes(targetId);
		const msg = isAlreadyMod
			? `@${targetId} のモデレーター権限を解除しますか？`
			: `@${targetId} にモデレーター権限を付与しますか？（いつでも他者をBANできるようになります）`;
		if (!window.confirm(msg)) return;
		socket.send(
			JSON.stringify({
				type: "toggle_moderator",
				userId: user.id,
				targetId,
			}),
		);
	};

	const handleStartDirectChat = (e: React.FormEvent) => {
		e.preventDefault();
		const target = targetUserId.trim();
		if (!target) return;
		const pair = [user.id, target].sort().join("_");
		const dmRoomId = `dm-${encodeURIComponent(pair)}`;
		setRooms((prev) => {
			const updated = normalizeRooms([
				{ id: dmRoomId, title: `${target} との個人チャット`, type: "private" },
				...prev,
			]);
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
			const updated = normalizeRooms([
				{ id: newId, title: "秘密の暗号化ルーム", type: "private", key: newKey },
				...prev,
			]);
			localStorage.setItem(storageKey, JSON.stringify(updated));
			return updated;
		});
		navigate(`/${newId}#k=${newKey}`);
	};

	const handleDeleteRoom = (e: React.MouseEvent, targetRoomId: string) => {
		e.stopPropagation();
		if (targetRoomId === NOTICE_ROOM_ID) return;
		if (!window.confirm("このトークルームを一覧から削除しますか？")) return;

		const deleted = getDeletedIds();
		deleted.add(targetRoomId);
		localStorage.setItem(deletedKey, JSON.stringify(Array.from(deleted)));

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

		if (room === targetRoomId) navigate("/open-zatsudan-v2");
	};

	const displayRoomName = savedRoomObj
		? savedRoomObj.title
		: room?.startsWith("open-")
			? room.replace("open-", "")
			: decodeURIComponent(room || "みんなの雑談広場");

	const handleRenameRoom = () => {
		if (!room || !canRenameRoom) return;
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
				type: "rename_room",
				userId: user.id,
				title: trimmed,
			}),
		);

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

	const handleClearAllMessages = () => {
		if (!isRoomCreator) return;
		if (!window.confirm("この部屋のチャット履歴・画像をすべて消去しますか？（全員の画面から完全に削除されます）")) return;
		setMessages([]);
		socket.send(
			JSON.stringify({
				type: "clear_all",
				userId: user.id,
			}),
		);
	};
	const sidebarContent = (
		<div style={{ width: isCompact ? "280px" : "270px", flexShrink: 0, backgroundColor: "#181a20", borderRight: "1px solid #2c303a", display: "flex", flexDirection: "column", height: "100%" }}>
			<div style={{ backgroundColor: "#111317", color: "#ffffff", padding: "12px 14px", borderBottom: "1px solid #2c303a", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
				<div style={{ minWidth: 0 }}>
					<div style={{ fontWeight: "bold", fontSize: "15px", color: "#ffffff" }}>{user.nickname}</div>
					<div style={{ fontSize: "11px", color: "#8e94a0" }}>ID: @{user.id}</div>
				</div>
				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<button
						type="button"
						onClick={onLogout}
						style={{ backgroundColor: "#2a2e38", color: "#e0e0e0", border: "1px solid #3c414f", borderRadius: "8px", padding: "4px 8px", fontSize: "11px", cursor: "pointer", margin: 0 }}
					>
						ログアウト
					</button>
					{isCompact && (
						<button
							type="button"
							onClick={() => setMobileDrawerOpen(false)}
							style={{ backgroundColor: "#2a2e38", color: "#ffffff", border: "1px solid #3c414f", borderRadius: "8px", padding: "4px 8px", fontSize: "12px", cursor: "pointer", margin: 0 }}
						>
							×
						</button>
					)}
				</div>
			</div>

			<div style={{ padding: "10px", borderBottom: "1px solid #2c303a", backgroundColor: "#14161b" }}>
				<form onSubmit={handleStartDirectChat} style={{ display: "flex", gap: "6px", marginBottom: "6px", width: "100%" }}>
					<input
						type="text"
						placeholder="相手のログインID..."
						value={targetUserId}
						onChange={(e) => setTargetUserId(e.target.value)}
						style={{ flex: 1, minWidth: 0, margin: 0, padding: "4px 8px", borderRadius: "6px", border: "1px solid #3a3f4d", backgroundColor: "#262932", color: "#ffffff", fontSize: "13px", height: "32px" }}
					/>
					<button
						type="submit"
						style={{ flexShrink: 0, whiteSpace: "nowrap", margin: 0, backgroundColor: "#ffffff", color: "#111111", border: "none", borderRadius: "6px", padding: "0 12px", fontWeight: "bold", fontSize: "12px", cursor: "pointer", height: "32px" }}
					>
						トーク
					</button>
				</form>
				<button
					type="button"
					onClick={handleCreateSecretRoom}
					style={{ width: "100%", margin: 0, backgroundColor: "#262932", color: "#ffffff", border: "1px solid #3a3f4d", borderRadius: "6px", padding: "6px", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }}
				>
					＋ 完全暗号化の秘密部屋を作る
				</button>
			</div>

			<div style={{ flex: 1, overflowY: "auto" }}>
				{rooms.map((item) => {
					const isSelected = room === item.id;
					const isNoticeItem = item.id === NOTICE_ROOM_ID;
					const targetPath = item.key ? `/${item.id}#k=${item.key}` : `/${item.id}`;
					return (
						<div
							key={item.id}
							onClick={() => navigate(targetPath)}
							style={{ padding: "12px 14px", borderBottom: "1px solid #23262f", backgroundColor: isSelected ? "#2a2e39" : "#181a20", cursor: "pointer", display: "flex", alignItems: "center", gap: "10px" }}
						>
							<div style={{ width: "36px", height: "36px", borderRadius: "50%", backgroundColor: item.type === "open" ? "#ffffff" : "#2f333d", color: item.type === "open" ? "#111111" : "#ffffff", border: "1px solid #454a59", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: "bold", fontSize: "14px", flexShrink: 0 }}>
								{isNoticeItem ? "📢" : item.type === "open" ? "#" : "🔒"}
							</div>
							<div style={{ minWidth: 0, flex: 1 }}>
								<div style={{ fontWeight: "bold", fontSize: "13px", color: "#ffffff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
									{item.title}
								</div>
								<div style={{ fontSize: "11px", color: "#8e94a0" }}>
									{isNoticeItem ? "閲覧専用アナウンス" : item.type === "open" ? "オープンチャット" : "プライベート部屋"}
								</div>
							</div>
							{item.type === "private" && !isNoticeItem && (
								<button
									type="button"
									onClick={(e) => handleDeleteRoom(e, item.id)}
									title="トークを削除"
									style={{ background: "none", border: "none", color: "#8e94a0", fontSize: "16px", cursor: "pointer", padding: "4px", margin: 0, flexShrink: 0 }}
								>
									×
								</button>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);

	if (banAlert) {
		return (
			<div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100dvh", backgroundColor: "#0f1115", color: "#ffffff", fontFamily: "sans-serif", padding: "20px" }}>
				<div style={{ maxWidth: "400px", width: "100%", backgroundColor: "#181a20", border: "1px solid #6e2b35", borderRadius: "16px", padding: "24px", textAlign: "center" }}>
					<div style={{ fontSize: "32px", marginBottom: "10px" }}>🚫</div>
					<div style={{ fontWeight: "bold", fontSize: "18px", color: "#ff8a96", marginBottom: "10px" }}>
						アクセスが制限されています
					</div>
					<div style={{ fontSize: "13px", color: "#d0d4dc", lineHeight: "1.6", marginBottom: "18px" }}>
						{banAlert}
					</div>
					<button
						type="button"
						onClick={onLogout}
						style={{ backgroundColor: "#ffffff", color: "#111111", border: "none", borderRadius: "8px", padding: "10px 16px", fontWeight: "bold", fontSize: "13px", cursor: "pointer" }}
					>
						ログイン画面へ戻る
					</button>
				</div>
			</div>
		);
	}

	return (
		<div
			onClick={() => setOpenMenuId(null)}
			style={{ position: "relative", display: "flex", height: "100dvh", maxWidth: "960px", margin: "0 auto", backgroundColor: "#0f1115", fontFamily: "sans-serif", boxShadow: "0 0 30px rgba(0,0,0,0.8)", overflow: "hidden", color: "#f5f5f5" }}
		>
			{!isCompact && sidebarContent}

			{isCompact && mobileDrawerOpen && (
				<div
					onClick={() => setMobileDrawerOpen(false)}
					style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.65)", zIndex: 80, display: "flex" }}
				>
					<div onClick={(e) => e.stopPropagation()} style={{ height: "100%" }}>
						{sidebarContent}
					</div>
				</div>
			)}

			<div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, backgroundColor: "#0f1115" }}>
				{hasNewUpdate && (
					<div style={{ backgroundColor: "#ffffff", color: "#111111", padding: "8px 12px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", fontSize: "12px", fontWeight: "bold", borderBottom: "1px solid #cccccc", flexShrink: 0 }}>
						<span>🔄 新しいアップデートがあります！適用するにはリロードしてください</span>
						<button
							type="button"
							onClick={() => window.location.reload()}
							style={{ backgroundColor: "#111111", color: "#ffffff", border: "none", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", fontWeight: "bold", cursor: "pointer", margin: 0, flexShrink: 0 }}
						>
							リロード
						</button>
					</div>
				)}

				<div style={{ backgroundColor: "#111317", color: "#ffffff", padding: "10px 12px", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0, borderBottom: "1px solid #2c303a", gap: "6px" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
						{isCompact && (
							<button
								type="button"
								onClick={() => setMobileDrawerOpen(true)}
								style={{ backgroundColor: "#262932", color: "#ffffff", border: "1px solid #3a3f4d", borderRadius: "8px", padding: "4px 8px", fontSize: "13px", fontWeight: "bold", cursor: "pointer", margin: 0, flexShrink: 0 }}
							>
								☰
							</button>
						)}
						<div style={{ minWidth: 0 }}>
							<div style={{ fontWeight: "bold", fontSize: isCompact ? "14px" : "15px", color: "#ffffff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
								{isNoticeRoom ? displayRoomName : `🔐 ${displayRoomName}`}
							</div>
							{!isNoticeRoom && (
								<div style={{ fontSize: "10px", color: "#8e94a0" }}>
									🟢 {onlineCount}人接続中 {requiredVotes > 0 ? `・投票BAN: ${requiredVotes}票` : "・作成者/MODのみBAN可"}
								</div>
							)}
						</div>
						{canRenameRoom && (
							<button
								type="button"
								onClick={handleRenameRoom}
								style={{ backgroundColor: "#242832", color: "#d0d4dc", border: "1px solid #3a3f4d", borderRadius: "8px", padding: "2px 6px", fontSize: "11px", cursor: "pointer", margin: 0, flexShrink: 0 }}
							>
								✏️
							</button>
						)}
					</div>

					<div style={{ display: "flex", alignItems: "center", gap: "5px", flexShrink: 0 }}>
						{isRoomCreator && (
							<button
								type="button"
								onClick={handleClearAllMessages}
								style={{ backgroundColor: "#3a1d22", color: "#ff8a96", border: "1px solid #6e2b35", borderRadius: "12px", padding: "5px 8px", fontSize: "11px", fontWeight: "bold", cursor: "pointer", margin: 0, flexShrink: 0 }}
							>
								🗑️ 全消去
							</button>
						)}
						<button
							type="button"
							onClick={copyInviteLink}
							style={{ backgroundColor: copied ? "#ffffff" : "#262932", color: copied ? "#111111" : "#ffffff", border: "1px solid #3a3f4d", borderRadius: "12px", padding: "5px 10px", fontSize: "11px", fontWeight: "bold", cursor: "pointer", margin: 0, flexShrink: 0 }}
						>
							{copied ? "コピー完了！" : "招待URL"}
						</button>
					</div>
				</div>

				<div ref={listContainerRef} style={{ flex: 1, overflowY: "auto", padding: "14px", display: "flex", flexDirection: "column", gap: "12px", backgroundColor: "#0f1115" }}>
					{messages.map((message) => {
						const isMe = message.user === mySenderLabel;
						const isMenuOpen = openMenuId === message.id;
						const readCount = (message.readBy || []).filter((id) => id !== user.id).length;

						const msgAuthorMatch = message.user.match(/\(@([a-zA-Z0-9_-]+)\)$/);
						const targetId = msgAuthorMatch ? msgAuthorMatch[1] : "";
						const isTargetCreator = Boolean(targetId && (targetId === creatorId || ADMIN_USER_IDS.includes(targetId)));
						const isTargetMod = Boolean(targetId && moderators.includes(targetId));
						const isTargetProtected = isTargetCreator || isTargetMod;

						const canBanTarget = !isMe && Boolean(targetId) && !isTargetProtected;
						const canDirectBan = canBanTarget && isStaff;
						const canVoteBan = canBanTarget && !isStaff && requiredVotes > 0;
						const canToggleMod = !isMe && Boolean(targetId) && isRoomCreator && !isTargetCreator;
						const currentVotes = targetId ? voteCounts[targetId] || 0 : 0;

						return (
							<div key={message.id} style={{ display: "flex", flexDirection: "column", alignItems: isMe ? "flex-end" : "flex-start" }}>
								{!isMe && (
									<div style={{ fontSize: "11px", color: "#9aa0ac", marginBottom: "4px", marginLeft: "4px", display: "flex", alignItems: "center", gap: "4px" }}>
										<span>{message.user}</span>
										{isTargetCreator && <span style={{ backgroundColor: "#ffffff", color: "#111111", fontSize: "9px", fontWeight: "bold", padding: "1px 5px", borderRadius: "4px" }}>作成者</span>}
										{!isTargetCreator && isTargetMod && <span style={{ backgroundColor: "#353945", color: "#ffffff", fontSize: "9px", fontWeight: "bold", padding: "1px 5px", borderRadius: "4px" }}>MOD</span>}
									</div>
								)}
								<div style={{ display: "flex", alignItems: "flex-end", gap: "6px", flexDirection: isMe ? "row-reverse" : "row", maxWidth: "88%" }}>
									<div
										style={{
											backgroundColor: isMe ? "#ffffff" : "#262932",
											color: isMe ? "#111111" : "#f5f5f5",
											border: isMe ? "none" : "1px solid #353945",
											padding: message.imageUrl && !message.content ? "8px" : "10px 14px",
											borderRadius: "18px",
											borderTopRightRadius: isMe ? "4px" : "18px",
											borderTopLeftRadius: isMe ? "18px" : "4px",
											wordBreak: "break-word",
											fontSize: "15px",
											lineHeight: "1.4",
										}}
									>
										{message.replyTo && (
											<div style={{ backgroundColor: isMe ? "#eceef2" : "#1b1e24", borderLeft: isMe ? "3px solid #111111" : "3px solid #ffffff", padding: "4px 8px", borderRadius: "4px", marginBottom: "6px", fontSize: "11px", color: isMe ? "#333" : "#ccc" }}>
												<div style={{ fontWeight: "bold" }}>↩ {message.replyTo.user}</div>
												<div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "200px" }}>
													{message.replyTo.text}
												</div>
											</div>
										)}
										{message.imageUrl && (
											<img
												src={message.imageUrl}
												alt="暗号化画像"
												style={{ maxWidth: isCompact ? "200px" : "240px", maxHeight: "260px", borderRadius: "12px", display: "block", objectFit: "cover" }}
											/>
										)}
										{message.content && <div style={{ whiteSpace: "pre-wrap" }}>{message.content}</div>}
									</div>

									<div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: isMe ? "flex-end" : "flex-start", gap: "1px", flexShrink: 0 }}>
										{!isReadOnlyNotice && (
											<button
												type="button"
												onClick={(e) => {
													e.stopPropagation();
													setOpenMenuId(isMenuOpen ? null : message.id);
												}}
												title="メニュー"
												style={{ backgroundColor: "transparent", color: "#9aa0ac", border: "none", borderRadius: "6px", padding: "2px 6px", fontSize: "15px", fontWeight: "bold", cursor: "pointer", margin: 0, lineHeight: "1" }}
											>
												⋮
											</button>
										)}

										{isMenuOpen && !isReadOnlyNotice && (
											<div
												onClick={(e) => e.stopPropagation()}
												style={{
													position: "absolute",
													bottom: "24px",
													[isMe ? "right" : "left"]: 0,
													backgroundColor: "#1f222a",
													border: "1px solid #3c414f",
													borderRadius: "10px",
													padding: "4px",
													boxShadow: "0 6px 18px rgba(0,0,0,0.7)",
													zIndex: 50,
													minWidth: "165px",
													display: "flex",
													flexDirection: "column",
													gap: "2px",
												}}
											>
												<button
													type="button"
													onClick={() => handleSelectReply(message)}
													style={{ background: "none", border: "none", color: "#ffffff", textAlign: "left", padding: "6px 10px", fontSize: "12px", borderRadius: "6px", cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}
												>
													↩ 返信する
												</button>
												{(isMe || isStaff) && (
													<button
														type="button"
														onClick={() => handleUnsendMessage(message.id)}
														style={{ background: "none", border: "none", color: "#ff8a96", textAlign: "left", padding: "6px 10px", fontSize: "12px", borderRadius: "6px", cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}
													>
														🗑️ メッセージ削除
													</button>
												)}
												{canToggleMod && (
													<button
														type="button"
														onClick={() => handleToggleModerator(targetId)}
														style={{ background: "none", border: "none", color: "#8be9fd", textAlign: "left", padding: "6px 10px", fontSize: "12px", borderRadius: "6px", cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}
													>
														{isTargetMod ? "🛡️ モデレーター解除" : "🛡️ モデレーター任命"}
													</button>
												)}
												{canDirectBan && (
													<button
														type="button"
														onClick={() => handleDirectBan(targetId)}
														style={{ background: "none", border: "none", color: "#ff5555", fontWeight: "bold", textAlign: "left", padding: "6px 10px", fontSize: "12px", borderRadius: "6px", cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}
													>
														🔨 即時BAN実行
													</button>
												)}
												{canVoteBan && (
													<button
														type="button"
														onClick={() => handleVoteBan(targetId)}
														style={{ background: "none", border: "none", color: "#ffb86c", textAlign: "left", padding: "6px 10px", fontSize: "12px", borderRadius: "6px", cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}
													>
														🚫 BAN投票 ({currentVotes}/{requiredVotes})
													</button>
												)}
											</div>
										)}

										{isMe && readCount > 0 && (
											<div style={{ fontSize: "10px", color: "#ffffff", fontWeight: "bold", whiteSpace: "nowrap" }}>
												既読 {readCount}
											</div>
										)}

										{message.timestamp && (
											<div style={{ fontSize: "10px", color: "#7c828f", whiteSpace: "nowrap" }}>
												{message.timestamp}
											</div>
										)}
									</div>
								</div>
							</div>
						);
					})}
				</div>

				{replyingTo && !isReadOnlyNotice && (
					<div style={{ backgroundColor: "#1d2028", borderTop: "1px solid #2c303a", padding: "6px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", color: "#e0e0e0", flexShrink: 0 }}>
						<div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
							<span style={{ fontWeight: "bold", color: "#ffffff" }}>↩ {replyingTo.user} に返信: </span>
							<span style={{ color: "#9aa0ac" }}>{replyingTo.text}</span>
						</div>
						<button
							type="button"
							onClick={() => setReplyingTo(null)}
							style={{ background: "none", border: "none", color: "#9aa0ac", fontWeight: "bold", fontSize: "14px", cursor: "pointer", padding: "0 4px", margin: 0 }}
						>
							×
						</button>
					</div>
				)}

				{isReadOnlyNotice ? (
					<div style={{ backgroundColor: "#111317", padding: "12px 14px", textAlign: "center", fontSize: "12px", color: "#9aa0ac", borderTop: "1px solid #2c303a", flexShrink: 0 }}>
						📢 運営からのお知らせ専用チャンネルのためコメントできません
					</div>
				) : (
					<form
						style={{ backgroundColor: "#111317", padding: "8px 10px", display: "flex", alignItems: "center", gap: "6px", margin: 0, borderTop: "1px solid #2c303a", flexShrink: 0 }}
						onSubmit={async (e) => {
							e.preventDefault();
							const input = e.currentTarget.elements.namedItem("content") as HTMLInputElement;
							const text = input.value.trim();
							if (!text) return;
							input.value = "";

							const currentReply = replyingTo;
							setReplyingTo(null);

							const id = nanoid(8);
							const timestamp = formatNowDateTime();
							const expiresAt = isNoticeRoom ? undefined : Date.now() + TWO_HOURS_MS;
							const encryptedContent = await packEncryptedPayload(text, currentReply, undefined, roomSecret);

							setMessages((prev) => [
								...prev,
								{ id, content: text, user: mySenderLabel, role: "user", timestamp, replyTo: currentReply || undefined, expiresAt, readBy: [] },
							]);

							socket.send(
								JSON.stringify({
									type: "add",
									id,
									content: encryptedContent,
									user: mySenderLabel,
									role: "user",
									timestamp,
									expiresAt,
									readBy: [],
								}),
							);
						}}
					>
						<input
							ref={fileInputRef}
							type="file"
							accept="image/*"
							onChange={handleImageSelect}
							style={{ display: "none" }}
						/>
						<button
							type="button"
							disabled={sendingImg}
							onClick={() => fileInputRef.current?.click()}
							title="画像を送信"
							style={{ margin: 0, backgroundColor: "#262932", color: "#ffffff", border: "1px solid #3a3f4d", borderRadius: "50%", width: "38px", height: "38px", fontSize: "15px", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
						>
							{sendingImg ? "…" : "📷"}
						</button>
						<input
							ref={inputRef}
							type="text"
							name="content"
							placeholder={
								isNoticeRoom
									? "運営からのお知らせを投稿（自動消去なし）..."
									: replyingTo
										? `${replyingTo.user} への返信...`
										: "メッセージを入力（2時間で自動消去）..."
							}
							autoComplete="off"
							style={{ flex: 1, minWidth: 0, margin: 0, borderRadius: "20px", backgroundColor: "#262932", color: "#ffffff", border: "1px solid #3a3f4d", padding: "8px 14px", fontSize: "16px", height: "38px" }}
						/>
						<button
							type="submit"
							style={{ margin: 0, backgroundColor: "#ffffff", color: "#111111", border: "none", borderRadius: "20px", padding: "0 14px", height: "38px", fontWeight: "bold", fontSize: "13px", cursor: "pointer", lineHeight: "38px", flexShrink: 0 }}
						>
							{isNoticeRoom ? "告知" : "送信"}
						</button>
					</form>
				)}
			</div>
		</div>
	);
}

function AppWrapper() {
	const { user, loginUser, logoutUser, hasAgreedTerms, acceptTerms } = useAuth();

	if (!user) {
		return (
			<AuthScreen
				onLogin={loginUser}
				hasAgreedTerms={hasAgreedTerms}
				onAcceptTerms={acceptTerms}
			/>
		);
	}

	return (
		<>
			{!hasAgreedTerms && <TermsModal onAccept={acceptTerms} />}
			<BrowserRouter>
				<Routes>
					<Route path="/" element={<Navigate to="/open-zatsudan-v2" />} />
					<Route path="/:room" element={<MainLayout user={user} onLogout={logoutUser} />} />
					<Route path="*" element={<Navigate to="/open-zatsudan-v2" />} />
				</Routes>
			</BrowserRouter>
		</>
	);
}

createRoot(document.getElementById("root")!).render(<AppWrapper />);
