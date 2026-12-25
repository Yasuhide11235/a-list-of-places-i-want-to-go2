import React, { useEffect, useMemo, useState } from "react";
import { initializeApp } from "firebase/app";
import {
    getAuth,
    GoogleAuthProvider,
    onAuthStateChanged,
    signInWithPopup,
    signOut,
} from "firebase/auth";
import {
    getFirestore,
    collection,
    doc,
    onSnapshot,
    setDoc,
    updateDoc,
    deleteDoc,
    writeBatch,
} from "firebase/firestore";

const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

const ALL_LIST_ID = "__ALL__";

const DEFAULT_LISTS = [
    { id: "want", name: "行きたい", order: 0 },
    { id: "cafe", name: "カフェ・グルメ", order: 1 },
    { id: "trip", name: "旅行先", order: 2 },
];

const DEFAULT_PLACES = [
    {
        id: "sample-1",
        listId: "want",
        name: "東京駅 周辺カフェ",
        memo: "朝の散歩ついでに寄りたい",
        mapUrl: "",
        order: 0,
        status: "none",
        arrivedAt: null,
        leftAt: null,
    },
];

function formatDateTimeForGCal(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return (
        d.getUTCFullYear() +
        pad(d.getUTCMonth() + 1) +
        pad(d.getUTCDate()) +
        "T" +
        pad(d.getUTCHours()) +
        pad(d.getUTCMinutes()) +
        pad(d.getUTCSeconds()) +
        "Z"
    );
}

function formatTimeShort(ms) {
    if (!ms) return "";
    return new Date(ms).toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
    });
}

function buildGoogleCalendarUrl(place, listName) {
    const startMs = place.arrivedAt || Date.now();
    const endMs = place.leftAt || startMs + 60 * 60 * 1000;
    const mapTarget =
        place.mapUrl?.trim() ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            place.name
        )}`;

    const details = [
        listName ? `リスト: ${listName}` : "",
        place.memo ? `メモ: ${place.memo}` : "",
        `Googleマップ: ${mapTarget}`,
    ]
        .filter(Boolean)
        .join("\n");

    const params = new URLSearchParams({
        action: "TEMPLATE",
        text: place.name,
        dates: `${formatDateTimeForGCal(startMs)}/${formatDateTimeForGCal(endMs)}`,
        details,
    });

    return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function openGoogleMaps(place) {
    const url =
        place.mapUrl?.trim() ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            place.name
        )}`;
    window.open(url, "_blank", "noopener,noreferrer");
}

export default function App() {
    const [user, setUser] = useState(null);
    const [authLoading, setAuthLoading] = useState(true);
    const [lists, setLists] = useState([]);
    const [places, setPlaces] = useState([]);
    const [activeListId, setActiveListId] = useState(ALL_LIST_ID);
    const [viewMode, setViewMode] = useState("list"); // "list" | "board"

    const [newListName, setNewListName] = useState("");
    const [placeForm, setPlaceForm] = useState({
        name: "",
        memo: "",
        mapUrl: "",
        listId: "want",
    });

    const [editingMemoId, setEditingMemoId] = useState(null);
    const [memoDraft, setMemoDraft] = useState("");
    const [savingMemoId, setSavingMemoId] = useState(null);

    const [draggedPlaceId, setDraggedPlaceId] = useState(null);
    const [errorMsg, setErrorMsg] = useState("");

    useEffect(() => {
        const unsub = onAuthStateChanged(auth, (u) => {
            setUser(u);
            setAuthLoading(false);
        });
        return () => unsub();
    }, []);

    useEffect(() => {
        if (!user) {
            setLists([]);
            setPlaces([]);
            return;
        }

        const listsRef = collection(db, "users", user.uid, "lists");
        const placesRef = collection(db, "users", user.uid, "places");

        let seeded = false;
        const unsubLists = onSnapshot(
            listsRef,
            async (snap) => {
                if (snap.empty && !seeded) {
                    seeded = true;
                    const batch = writeBatch(db);
                    DEFAULT_LISTS.forEach((l) => {
                        batch.set(doc(db, "users", user.uid, "lists", l.id), l);
                    });
                    DEFAULT_PLACES.forEach((p) => {
                        batch.set(doc(db, "users", user.uid, "places", p.id), p);
                    });
                    await batch.commit();
                    return;
                }
                const items = snap.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
                setLists(items);
                if (items.length > 0 && !items.some((i) => i.id === placeForm.listId)) {
                    setPlaceForm((prev) => ({ ...prev, listId: items[0].id }));
                }
            },
            (err) => setErrorMsg(err.message)
        );

        const unsubPlaces = onSnapshot(
            placesRef,
            (snap) => {
                const items = snap.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
                setPlaces(items);
            },
            (err) => setErrorMsg(err.message)
        );

        return () => {
            unsubLists();
            unsubPlaces();
        };
    }, [user]);

    const listMap = useMemo(() => {
        const m = {};
        lists.forEach((l) => {
            m[l.id] = l.name;
        });
        return m;
    }, [lists]);

    const visiblePlaces = useMemo(() => {
        if (activeListId === ALL_LIST_ID) return places;
        return places.filter((p) => p.listId === activeListId);
    }, [places, activeListId]);

    const handleLogin = async () => {
        setErrorMsg("");
        try {
            await signInWithPopup(auth, provider);
        } catch (e) {
            setErrorMsg(e.message);
        }
    };

    const handleLogout = async () => {
        await signOut(auth);
    };

    const handleAddList = async (e) => {
        e.preventDefault();
        if (!user || !newListName.trim()) return;
        const id = `list-${Date.now()}`;
        await setDoc(doc(db, "users", user.uid, "lists", id), {
            name: newListName.trim(),
            order: lists.length,
        });
        setNewListName("");
        setActiveListId(id);
    };

    const handleDeleteList = async (listId) => {
        if (!user) return;
        if (!window.confirm("このリストを削除しますか？（中のスポットも削除されます）")) {
            return;
        }
        const batch = writeBatch(db);
        batch.delete(doc(db, "users", user.uid, "lists", listId));
        places
            .filter((p) => p.listId === listId)
            .forEach((p) => batch.delete(doc(db, "users", user.uid, "places", p.id)));
        await batch.commit();
        if (activeListId === listId) setActiveListId(ALL_LIST_ID);
    };

    const handleAddPlace = async (e) => {
        e.preventDefault();
        if (!user || !placeForm.name.trim()) return;
        const targetListId =
            activeListId !== ALL_LIST_ID ? activeListId : placeForm.listId || lists[0]?.id || "want";
        const id = `place-${Date.now()}`;
        const sameListCount = places.filter((p) => p.listId === targetListId).length;
        await setDoc(doc(db, "users", user.uid, "places", id), {
            listId: targetListId,
            name: placeForm.name.trim(),
            memo: placeForm.memo.trim(),
            mapUrl: placeForm.mapUrl.trim(),
            order: sameListCount,
            status: "none",
            arrivedAt: null,
            leftAt: null,
        });
        setPlaceForm((prev) => ({ ...prev, name: "", memo: "", mapUrl: "" }));
    };

    const handleStartEditMemo = (place) => {
        setEditingMemoId(place.id);
        setMemoDraft(place.memo || "");
        setErrorMsg("");
    };

    const handleCancelEditMemo = () => {
        setEditingMemoId(null);
        setMemoDraft("");
    };

    const handleSaveMemo = async (placeId) => {
        if (!user) return;
        setSavingMemoId(placeId);
        setErrorMsg("");
        try {
            await updateDoc(doc(db, "users", user.uid, "places", placeId), {
                memo: memoDraft.trim(),
                updatedAt: Date.now(),
            });
            setEditingMemoId(null);
            setMemoDraft("");
        } catch (e) {
            setErrorMsg(e.message);
        } finally {
            setSavingMemoId(null);
        }
    };

    const handleMovePlace = async (placeId, targetListId) => {
        if (!user) return;
        await updateDoc(doc(db, "users", user.uid, "places", placeId), {
            listId: targetListId,
        });
    };

    const handleDeletePlace = async (placeId) => {
        if (!user) return;
        if (editingMemoId === placeId) {
            setEditingMemoId(null);
            setMemoDraft("");
        }
        await deleteDoc(doc(db, "users", user.uid, "places", placeId));
    };

    const handleDropOnPlace = async (targetPlace) => {
        if (!user || !draggedPlaceId || draggedPlaceId === targetPlace.id) return;
        const dragged = places.find((p) => p.id === draggedPlaceId);
        if (!dragged) return;

        const targetListId = targetPlace.listId;
        const siblings = places
            .filter((p) => p.listId === targetListId && p.id !== dragged.id)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

        const insertIndex = siblings.findIndex((p) => p.id === targetPlace.id);
        const nextOrderList = [...siblings];
        nextOrderList.splice(insertIndex >= 0 ? insertIndex : nextOrderList.length, 0, {
            ...dragged,
            listId: targetListId,
        });

        const batch = writeBatch(db);
        nextOrderList.forEach((item, idx) => {
            batch.update(doc(db, "users", user.uid, "places", item.id), {
                listId: targetListId,
                order: idx,
            });
        });
        await batch.commit();
        setDraggedPlaceId(null);
    };

    const handleDropOnList = async (targetListId) => {
        if (!user || !draggedPlaceId) return;
        const count = places.filter((p) => p.listId === targetListId).length;
        await updateDoc(doc(db, "users", user.uid, "places", draggedPlaceId), {
            listId: targetListId,
            order: count,
        });
        setDraggedPlaceId(null);
    };

    const handleStatusClick = async (place) => {
        if (!user) return;
        const now = Date.now();
        const ref = doc(db, "users", user.uid, "places", place.id);

        if (!place.status || place.status === "none") {
            await updateDoc(ref, {
                status: "arrived",
                arrivedAt: now,
                leftAt: null,
            });
            return;
        }

        if (place.status === "arrived") {
            const updated = { ...place, status: "visited", leftAt: now };
            await updateDoc(ref, {
                status: "visited",
                leftAt: now,
            });
            const calUrl = buildGoogleCalendarUrl(updated, listMap[place.listId] || "");
            window.open(calUrl, "_blank", "noopener,noreferrer");
        }
    };

    const handleResetStatus = async (placeId) => {
        if (!user) return;
        await updateDoc(doc(db, "users", user.uid, "places", placeId), {
            status: "none",
            arrivedAt: null,
            leftAt: null,
        });
    };

    if (authLoading) {
        return <div style={{ padding: 24 }}>読み込み中...</div>;
    }

    if (!user) {
        return (
            <div style={{ maxWidth: 420, margin: "80px auto", padding: 24, textAlign: "center" }}>
                <h1>行きたいところリスト</h1>
                <p>PC・スマホ間で同期するにはGoogleログインが必要です。</p>
                <button onClick={handleLogin} style={{ padding: "10px 18px", fontSize: 16 }}>
                    Googleでログイン
                </button>
                {errorMsg && <p style={{ color: "crimson" }}>{errorMsg}</p>}
            </div>
        );
    }

    const renderPlaceCard = (place) => {
        const isEditingMemo = editingMemoId === place.id;
        const isSavingMemo = savingMemoId === place.id;
        const statusLabel =
            place.status === "arrived"
                ? "到着済"
                : place.status === "visited"
                    ? "訪問済"
                    : "到着";

        return (
            <div
                key={place.id}
                draggable={!isEditingMemo}
                onDragStart={() => setDraggedPlaceId(place.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropOnPlace(place)}
                style={{
                    border: "1px solid #ddd",
                    borderRadius: 10,
                    padding: 12,
                    marginBottom: 10,
                    background: "#fff",
                    textAlign: "left",
                }}
            >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span title="ドラッグして並べ替え" style={{ cursor: "grab", userSelect: "none" }}>
                        ≡
                    </span>
                    <strong>{place.name}</strong>
                    {activeListId === ALL_LIST_ID && (
                        <span
                            style={{
                                fontSize: 12,
                                padding: "2px 8px",
                                borderRadius: 999,
                                background: "#eef2ff",
                            }}
                        >
                            {listMap[place.listId] || "未分類"}
                        </span>
                    )}
                    {place.arrivedAt && (
                        <span style={{ fontSize: 12, color: "#555" }}>
                            {formatTimeShort(place.arrivedAt)}
                            {place.leftAt ? ` 〜 ${formatTimeShort(place.leftAt)}` : " 〜"}
                        </span>
                    )}
                </div>

                <div style={{ marginTop: 8, textAlign: "left" }}>
                    {isEditingMemo ? (
                        <div>
                            <textarea
                                value={memoDraft}
                                onChange={(e) => setMemoDraft(e.target.value)}
                                rows={3}
                                placeholder="営業時間、おすすめメニュー、注意点など..."
                                autoFocus
                                style={{
                                    width: "100%",
                                    boxSizing: "border-box",
                                    padding: 8,
                                    borderRadius: 6,
                                    border: "1px solid #94a3b8",
                                    fontFamily: "inherit",
                                    fontSize: 14,
                                    textAlign: "left",
                                }}
                            />
                            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
                                <button
                                    type="button"
                                    onClick={handleCancelEditMemo}
                                    disabled={isSavingMemo}
                                >
                                    キャンセル
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSaveMemo(place.id)}
                                    disabled={isSavingMemo}
                                >
                                    {isSavingMemo ? "保存中..." : "メモを保存"}
                                </button>
                            </div>
                        </div>
                    ) : place.memo ? (
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                            <p
                                style={{
                                    margin: 0,
                                    color: "#444",
                                    whiteSpace: "pre-wrap",
                                    flex: 1,
                                    textAlign: "left",
                                }}
                            >
                                {place.memo}
                            </p>
                            <button type="button" onClick={() => handleStartEditMemo(place)}>
                                メモ編集
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={() => handleStartEditMemo(place)}
                            style={{ fontSize: 13, color: "#475569", textAlign: "left" }}
                        >
                            ＋ メモを追加
                        </button>
                    )}
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                    <button onClick={() => handleStatusClick(place)} disabled={place.status === "visited"}>
                        {statusLabel}
                    </button>

                    {place.status === "visited" && (
                        <a
                            href={buildGoogleCalendarUrl(place, listMap[place.listId] || "")}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            カレンダーに追加
                        </a>
                    )}

                    {place.status && place.status !== "none" && (
                        <button onClick={() => handleResetStatus(place.id)}>リセット</button>
                    )}

                    <button onClick={() => openGoogleMaps(place)}>Googleマップ</button>

                    <select
                        value={place.listId}
                        onChange={(e) => handleMovePlace(place.id, e.target.value)}
                        aria-label="リスト移動"
                    >
                        {lists.map((l) => (
                            <option key={l.id} value={l.id}>
                                移動: {l.name}
                            </option>
                        ))}
                    </select>

                    <button onClick={() => handleDeletePlace(place.id)}>削除</button>
                </div>
            </div>
        );
    };

    return (
        <div style={{ display: "flex", minHeight: "100vh", fontFamily: "sans-serif" }}>
            <aside style={{ width: 240, borderRight: "1px solid #e5e7eb", padding: 16 }}>
                <h2>リスト</h2>
                <button
                    onClick={() => setActiveListId(ALL_LIST_ID)}
                    style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        padding: 8,
                        marginBottom: 6,
                        fontWeight: activeListId === ALL_LIST_ID ? "bold" : "normal",
                    }}
                >
                    すべて ({places.length})
                </button>

                {lists.map((list) => {
                    const count = places.filter((p) => p.listId === list.id).length;
                    return (
                        <div
                            key={list.id}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => handleDropOnList(list.id)}
                            style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 6 }}
                        >
                            <button
                                onClick={() => setActiveListId(list.id)}
                                style={{
                                    flex: 1,
                                    textAlign: "left",
                                    padding: 8,
                                    fontWeight: activeListId === list.id ? "bold" : "normal",
                                }}
                            >
                                {list.name} ({count})
                            </button>
                            <button onClick={() => handleDeleteList(list.id)} title="削除">
                                ×
                            </button>
                        </div>
                    );
                })}

                <form onSubmit={handleAddList} style={{ display: "flex", gap: 4, marginTop: 12 }}>
                    <input
                        value={newListName}
                        onChange={(e) => setNewListName(e.target.value)}
                        placeholder="新しいリスト名"
                        style={{ flex: 1, minWidth: 0 }}
                    />
                    <button type="submit">追加</button>
                </form>

                <div style={{ marginTop: 24, fontSize: 12, color: "#666" }}>
                    <div>{user.email}</div>
                    <button onClick={handleLogout} style={{ marginTop: 6 }}>
                        ログアウト
                    </button>
                </div>
            </aside>

            <main style={{ flex: 1, padding: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <h1>{activeListId === ALL_LIST_ID ? "すべてのリスト" : listMap[activeListId] || "リスト"}</h1>
                    <div style={{ display: "flex", gap: 8 }}>
                        <button onClick={() => setViewMode("list")}>リスト表示</button>
                        <button onClick={() => setViewMode("board")}>ボード表示</button>
                    </div>
                </div>

                {errorMsg && <p style={{ color: "crimson" }}>{errorMsg}</p>}

                <form
                    onSubmit={handleAddPlace}
                    style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}
                >
                    <input
                        required
                        value={placeForm.name}
                        onChange={(e) => setPlaceForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="店名・場所名"
                    />
                    <input
                        value={placeForm.memo}
                        onChange={(e) => setPlaceForm((p) => ({ ...p, memo: e.target.value }))}
                        placeholder="メモ"
                    />
                    <input
                        value={placeForm.mapUrl}
                        onChange={(e) => setPlaceForm((p) => ({ ...p, mapUrl: e.target.value }))}
                        placeholder="GoogleマップURL（任意）"
                    />
                    {activeListId === ALL_LIST_ID && (
                        <select
                            value={placeForm.listId}
                            onChange={(e) => setPlaceForm((p) => ({ ...p, listId: e.target.value }))}
                        >
                            {lists.map((l) => (
                                <option key={l.id} value={l.id}>
                                    {l.name}
                                </option>
                            ))}
                        </select>
                    )}
                    <button type="submit">追加</button>
                </form>

                {viewMode === "board" ? (
                    <div style={{ display: "flex", gap: 16, overflowX: "auto", alignItems: "flex-start" }}>
                        {lists.map((list) => {
                            const items = places.filter((p) => p.listId === list.id);
                            return (
                                <div
                                    key={list.id}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={() => handleDropOnList(list.id)}
                                    style={{
                                        minWidth: 280,
                                        background: "#f8fafc",
                                        border: "1px solid #e2e8f0",
                                        borderRadius: 10,
                                        padding: 12,
                                    }}
                                >
                                    <h3>
                                        {list.name} ({items.length})
                                    </h3>
                                    {items.map(renderPlaceCard)}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div>{visiblePlaces.map(renderPlaceCard)}</div>
                )}
            </main>
        </div>
    );
}