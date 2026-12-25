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
  const [savingMemoId, setSavingMemo