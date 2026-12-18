"use client";
import { useState, useEffect, useRef } from "react";
import * as XLSX from "xlsx";
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, VerticalAlign, ShadingType } from "docx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  Plus,
  X,
  Download,
  Bell,
  LogOut,
  ShieldCheck,
  PieChart,
  Calendar,
  Check,
  Sun,
  Moon,
  Pencil,
  Users,
  Tags,
  Flag,
  ChevronLeft,
  ChevronRight,
  Smartphone,
  LayoutGrid,
  FileText,
  Palette,
  GitBranch,
  Star,
  Maximize,
  Minimize,
  Settings,
  Trash2,
  Eye,
  Search,
  Inbox,
} from "lucide-react";
import SubmitterPortal from "./SubmitterPortal";
import RequestsInbox from "./RequestsInbox";
import { formatDateInput, safeHref, CopyButton, selectableText } from "./requestUi";
import { deriveProgress, progressGroup, locateRequestCard, requestCardId } from "../lib/requestProgress";
import { ROLE_LABEL } from "../lib/roles";

// Install a window.storage shim that forwards to the Next.js API routes
// (backed by Vercel KV) instead of Claude's artifact storage. The call
// signature — get/set/delete(key, shared) and list(prefix, shared) — is kept
// identical so the rest of this component needs no further changes.
if (typeof window !== "undefined" && !window.__ruangStorageInstalled) {
  window.__ruangStorageInstalled = true;
  window.storage = {
    async get(key, shared) {
      const res = await fetch(`/api/kv?key=${encodeURIComponent(key)}&shared=${!!shared}`, { credentials: "include" });
      if (res.status === 404) throw new Error("not found");
      if (!res.ok) throw new Error("storage error");
      const data = await res.json();
      return { key, value: data.value, shared: !!shared };
    },
    async set(key, value, shared) {
      const res = await fetch("/api/kv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ key, value, shared: !!shared }),
      });
      if (!res.ok) throw new Error("storage error");
      return { key, value, shared: !!shared };
    },
    async delete(key, shared) {
      const res = await fetch(`/api/kv?key=${encodeURIComponent(key)}&shared=${!!shared}`, { method: "DELETE", credentials: "include" });
      return { key, deleted: res.ok, shared: !!shared };
    },
    async list(prefix, shared) {
      const res = await fetch(`/api/kv/list?prefix=${encodeURIComponent(prefix || "")}&shared=${!!shared}`, { credentials: "include" });
      const data = await res.json().catch(() => ({ keys: [] }));
      return { keys: data.keys || [], prefix, shared: !!shared };
    },
  };
}

const PERSONAL_INDEX_KEY = "ruang-personal-index";
const SHARED_INDEX_KEY = "ruang-shared-index";
const dataKey = (id) => `ruang-data-${id}`;
const DEFAULT_CARD_TYPES = [
  "Video Semenit",
  "Kalam Ulama",
  "Poster Dakwah",
  "Video Dokumentasi/Konten",
  "Poster Kajian/TA",
  "Desain Cetak",
  "Desain Poster Divisi",
];

const MOOD_COLORS = ["#FEF3C7", "#DBEAFE", "#DCFCE7", "#FCE7F3", "#EDE9FE", "#FFE4E6", "#E0F2FE", "#FFEDD5"];
const MINDMAP_PALETTE = ["#3B82F6", "#EF4444", "#10B981", "#F59E0B", "#8B5CF6", "#EC4899", "#14B8A6", "#F97316"];

function formatCreatedDate(ts) {
  try {
    return new Date(ts).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  } catch (e) {
    return "";
  }
}

// Converts a timestamp to the "YYYY-MM-DD" shape a <input type="date"> needs,
// using local calendar fields (not UTC) so the picker shows the day the
// person actually chose.
function toDateInputValue(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// A manually-picked date (past or future) always starts its countdown at
// 08:00 local time on that day, so the duration/overdue math has a
// consistent, predictable anchor regardless of what time it is right now.
function dateInputToTimestamp(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d, 8, 0, 0, 0).getTime();
}

// Picking "today" means "start counting from right now" (the actual
// creation/edit moment), not from a fixed 08:00 — the 08:00 anchor is only
// for a date that's genuinely different from today (past or future).
function resolveManualCreatedAt(dateStr) {
  if (!dateStr) return undefined;
  const todayStr = toDateInputValue(Date.now());
  return dateStr === todayStr ? Date.now() : dateInputToTimestamp(dateStr);
}

// The "mulai 08:00 di tanggal ini" hint should only show for a date that's
// tomorrow or later — not for today (which just uses the current time), and
// not for a past date either.
function startDateHint(dateStr) {
  if (!dateStr) return "kosongkan = hari ini";
  const todayStr = toDateInputValue(Date.now());
  if (dateStr === todayStr) return "mulai dari waktu sekarang";
  if (dateStr > todayStr) return "mulai 08:00 di tanggal ini";
  return "tanggal lampau · dihitung mulai 08:00";
}

const uid = () => Math.random().toString(36).slice(2, 10);

const UNIT_MS = { menit: 60000, jam: 3600000, hari: 86400000 };
const UNIT_LABEL = { menit: "menit", jam: "jam", hari: "hari" };
const DUE_SOON_MS = 12 * UNIT_MS.jam;

// ---- Month helpers (papan bulanan) ----
// Each board now keeps a separate set of columns/cards per calendar month
// ("monthly"), so switching months shows a genuinely different board while
// past months stay exactly as they were left.
const MONTH_NAMES_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

// Warna titik status kolom, gaya ClickUp — dipilih berdasar posisi kolom
// (bukan nama), jadi tetap konsisten meski kolom di-rename atau ditambah.
const COLUMN_DOT_COLORS = ["#9CA3AF", "#3B82F6", "#10B981", "#F59E0B", "#8B5CF6", "#EC4899", "#06B6D4"];
function columnDotColor(index) {
  return COLUMN_DOT_COLORS[index % COLUMN_DOT_COLORS.length];
}

function monthKeyOf(year, monthIndex0) {
  return `${year}-${String(monthIndex0 + 1).padStart(2, "0")}`;
}
function currentMonthKey() {
  const d = new Date();
  return monthKeyOf(d.getFullYear(), d.getMonth());
}
function monthKeyFromTimestamp(ts) {
  const d = new Date(ts);
  return monthKeyOf(d.getFullYear(), d.getMonth());
}
function parseMonthKey(key) {
  const [y, m] = key.split("-").map(Number);
  return { year: y, monthIndex0: m - 1 };
}
function monthKeyLabel(key) {
  const { year, monthIndex0 } = parseMonthKey(key);
  return `${MONTH_NAMES_ID[monthIndex0]} ${year}`;
}
function shiftMonthKey(key, delta) {
  const { year, monthIndex0 } = parseMonthKey(key);
  const d = new Date(year, monthIndex0 + delta, 1);
  return monthKeyOf(d.getFullYear(), d.getMonth());
}
function defaultColumnsTemplate(seed) {
  const s = seed || uid();
  return [
    { id: `${s}-c0`, name: "Belum Dikerjakan", cardIds: [] },
    { id: `${s}-c1`, name: "Sedang Dikerjakan", cardIds: [] },
    { id: `${s}-c2`, name: "Selesai", cardIds: [] },
  ];
}
// Returns the month's board (columns+cards), or a fresh (not yet persisted)
// one seeded deterministically from the month key — so every caller asking
// about the same never-visited month sees the exact same column ids, instead
// of a fresh random set each time (which would break renaming/moving/adding
// before that month has been "touched" for the first time).
// Cocokkan kartu dengan kata kunci pencarian: nama kartu, jenis kartu, atau
// anggota terlibat (tanpa membedakan huruf besar/kecil).
function cardMatchesQuery(card, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return true;
  if ((card.text || "").toLowerCase().includes(q)) return true;
  if ((card.cardType || "").toLowerCase().includes(q)) return true;
  if ((card.requester || "").toLowerCase().includes(q)) return true;
  return (card.involvedMembers || []).some((m) => (m || "").toLowerCase().includes(q));
}

function getMonthBoard(board, monthKey) {
  if (board.monthly && board.monthly[monthKey]) return board.monthly[monthKey];
  return { columns: defaultColumnsTemplate(monthKey), cards: {} };
}

// ---- Pengajuan dari luar tim media -> kartu di papan penerima ----
// Kartu dibuat dengan id tetap (req-<id>) sehingga proses ini idempotent:
// dijalankan dua kali (atau oleh dua operator sekaligus) tidak membuat kartu ganda.
function buildCardFromRequest(r, cardTypes) {
  const now = Date.now();
  let days = 1;
  if (r.neededBy) {
    const dueTs = dateInputToTimestamp(r.neededBy) + 9 * UNIT_MS.jam; // sampai jam 17.00 hari itu
    days = Math.max(1, Math.ceil((dueTs - now) / UNIT_MS.hari));
  }
  const knownType = r.cardType && (cardTypes || []).includes(r.cardType);
  const description = !knownType && r.cardType ? `Jenis diminta: ${r.cardType}${r.description ? `\n\n${r.description}` : ""}` : r.description || "";
  return {
    id: requestCardId(r.id),
    text: r.title,
    createdAt: r.createdAt || now,
    duration: { amount: days, unit: "hari" },
    involvedMembers: [],
    cardType: knownType ? r.cardType : "",
    qty: Number(r.qty) > 0 ? Number(r.qty) : 1,
    checked: false,
    priority: !!r.urgent,
    requestId: r.id,
    requestRev: Number(r.rev) || 0,
    requester: r.submitter,
    description,
    neededBy: r.neededBy || "",
    link: r.link || "",
  };
}

function applyRequestsToBoard(d, boardId, monthKey, pending) {
  const board = d.boards[boardId];
  if (!board) return d;
  const monthly = { ...(board.monthly || {}) };
  let changed = false;
  for (const r of pending) {
    const cid = requestCardId(r.id);
    const exists = Object.values(monthly).some((mb) => mb && mb.cards && mb.cards[cid]);
    if (exists) continue;
    const mb = monthly[monthKey] || { columns: defaultColumnsTemplate(monthKey), cards: {} };
    if (!mb.columns.length) continue;
    monthly[monthKey] = {
      ...mb,
      cards: { ...mb.cards, [cid]: buildCardFromRequest(r, d.cardTypes) },
      // Kartu baru selalu di paling atas kolom pertama (Belum Dikerjakan).
      columns: mb.columns.map((c, i) => (i === 0 ? { ...c, cardIds: [cid, ...c.cardIds] } : c)),
    };
    changed = true;
  }
  return changed ? { ...d, boards: { ...d.boards, [boardId]: { ...board, monthly } } } : d;
}

const emptyWorkspaceData = () => ({
  boards: {},
  boardOrder: [],
  notes: {},
  noteOrder: [],
  moodboards: {},
  moodboardOrder: [],
  mindmaps: {},
  mindmapOrder: [],
  cardTypes: [...DEFAULT_CARD_TYPES],
  calendarNotes: {},
  active: { type: "none" },
});

const sampleWorkspaceData = () => {
  const boardId = uid();
  const col1 = uid(), col2 = uid(), col3 = uid();
  const card1 = uid(), card2 = uid();
  const now = Date.now();
  return {
    boards: {
      [boardId]: {
        id: boardId,
        name: "Papan Pertama",
        monthly: {
          [currentMonthKey()]: {
            columns: [
              { id: col1, name: "Belum Dikerjakan", cardIds: [card1] },
              { id: col2, name: "Sedang Dikerjakan", cardIds: [card2] },
              { id: col3, name: "Selesai", cardIds: [] },
            ],
            cards: {
              [card1]: { id: card1, text: "Centang kartu ini untuk pindah otomatis", createdAt: now, duration: null, involvedMembers: [], cardType: "Video Semenit", qty: 1, checked: false },
              [card2]: { id: card2, text: "Centang di sini untuk tandai selesai", createdAt: now, duration: { amount: 10, unit: "jam" }, involvedMembers: [], cardType: "Poster Dakwah", qty: 1, checked: false },
            },
          },
        },
      },
    },
    boardOrder: [boardId],
    notes: {},
    noteOrder: [],
    moodboards: {},
    moodboardOrder: [],
    mindmaps: {},
    mindmapOrder: [],
    cardTypes: [...DEFAULT_CARD_TYPES],
    calendarNotes: {},
    active: { type: "board", id: boardId },
  };
};

// Kolom papan dikunci: selalu tiga kolom ini, dalam urutan ini. Progres pengajuan
// (Diterima / Dikerjakan / Selesai) dihitung dari posisi kolom, jadi struktur ini tidak boleh berubah.
const FIXED_COLUMNS = ["Belum Dikerjakan", "Sedang Dikerjakan", "Selesai"];

// Memulihkan struktur tiga kolom pada satu bulan, tanpa membuang kartu:
//  - kolom bernama sama dipakai apa adanya; kolom bernama lain mengisi slot yang kosong
//  - slot yang hilang (mis. kolom pernah terhapus) dibuat ulang dalam keadaan kosong
//  - kartu dari kolom ekstra dipindah ke "Selesai"; kartu tanpa kolom dikembalikan ke "Belum Dikerjakan"
function normalizeColumns(columns, cards, monthKey) {
  const key = (n) => String(n || "").trim().toLowerCase();
  const used = new Set();
  const slotIdx = FIXED_COLUMNS.map((name) => {
    const i = columns.findIndex((c, idx) => !used.has(idx) && key(c.name) === key(name));
    if (i >= 0) used.add(i);
    return i;
  });
  const leftovers = columns.map((c, i) => i).filter((i) => !used.has(i));
  const takenIds = new Set();
  const result = FIXED_COLUMNS.map((name, slot) => {
    let src = slotIdx[slot] >= 0 ? columns[slotIdx[slot]] : null;
    if (!src && leftovers.length) src = columns[leftovers.shift()];
    let id = src && src.id ? src.id : `${monthKey}-c${slot}`;
    if (takenIds.has(id)) id = uid();
    takenIds.add(id);
    return { id, name, cardIds: src && Array.isArray(src.cardIds) ? [...src.cardIds] : [] };
  });
  leftovers.forEach((i) => {
    (columns[i].cardIds || []).forEach((cid) => {
      if (!result[2].cardIds.includes(cid)) result[2].cardIds.push(cid);
    });
  });
  const placed = new Set();
  result.forEach((c) => c.cardIds.forEach((cid) => placed.add(cid)));
  Object.keys(cards).forEach((cid) => {
    if (!placed.has(cid)) result[0].cardIds.push(cid);
  });
  return result;
}

function normalizeWsData(raw) {
  const base = raw ? raw : emptyWorkspaceData();
  const cardTypes = base.cardTypes && base.cardTypes.length ? base.cardTypes : [...DEFAULT_CARD_TYPES];
  const calendarNotes = base.calendarNotes || {};
  const boards = { ...(base.boards || {}) };
  const moodboards = { ...(base.moodboards || {}) };
  const moodboardOrder = base.moodboardOrder || Object.keys(moodboards);
  const mindmaps = { ...(base.mindmaps || {}) };
  const mindmapOrder = base.mindmapOrder || Object.keys(mindmaps);

  // Normalizes one month's { columns, cards } bucket: fills in defaults that
  // older cards may be missing (involvedMembers/cardType/qty/startedAt).
  const normalizeMonthBoard = (monthBoard, monthKey) => {
    const columns = monthBoard.columns || [];
    const cards = { ...(monthBoard.cards || {}) };
    Object.keys(cards).forEach((cid) => {
      const card = cards[cid];
      const involvedMembers = card.involvedMembers ? card.involvedMembers : card.assignee ? [card.assignee] : [];
      const qty = Number(card.qty) > 0 ? Number(card.qty) : 1;
      // Kartu lama (dari sebelum fitur "timer aktif setelah dikerjakan") yang
      // sudah lanjut ke kolom kedua atau lebih dianggap sudah berjalan sejak
      // dibuat, supaya hitung mundurnya tidak tiba-tiba hilang.
      let startedAt = card.startedAt;
      if (!startedAt) {
        const colIndex = columns.findIndex((c) => c.cardIds && c.cardIds.includes(cid));
        if (colIndex >= 1) startedAt = card.createdAt;
      }
      cards[cid] = { ...card, involvedMembers, cardType: card.cardType || "", qty, priority: !!card.priority, startedAt };
    });
    return { columns: normalizeColumns(columns, cards, monthKey), cards };
  };

  Object.keys(boards).forEach((bid) => {
    const board = boards[bid];
    let monthly = board.monthly ? { ...board.monthly } : null;
    // Legacy shape (pre-month-feature): the board's cards/columns lived at
    // the top level. Migrate them into the CURRENT month so nothing is
    // reset — existing work stays exactly where it was left.
    if (!monthly) {
      monthly = { [currentMonthKey()]: { columns: board.columns || defaultColumnsTemplate(), cards: board.cards || {} } };
    }
    Object.keys(monthly).forEach((mk) => {
      monthly[mk] = normalizeMonthBoard(monthly[mk], mk);
    });
    boards[bid] = { id: board.id, name: board.name, monthly };
  });

  Object.keys(moodboards).forEach((mid) => {
    const mb = moodboards[mid];
    const items = mb.items || {};
    Object.keys(items).forEach((iid) => {
      const it = items[iid];
      items[iid] = { id: iid, text: it.text || "", x: Number(it.x) || 0, y: Number(it.y) || 0, color: it.color || MOOD_COLORS[0] };
    });
    moodboards[mid] = { id: mb.id || mid, title: mb.title || "Moodboard", items, itemOrder: mb.itemOrder && mb.itemOrder.length ? mb.itemOrder.filter((iid) => items[iid]) : Object.keys(items) };
  });

  Object.keys(mindmaps).forEach((mmid) => {
    const mm = mindmaps[mmid];
    const nodes = mm.nodes || {};
    Object.keys(nodes).forEach((nid) => {
      const n = nodes[nid];
      nodes[nid] = { id: nid, text: n.text || "", x: Number(n.x) || 0, y: Number(n.y) || 0, color: n.color || MINDMAP_PALETTE[0], parentId: n.parentId || null };
    });
    mindmaps[mmid] = { id: mm.id || mmid, title: mm.title || "Mind Map", rootId: mm.rootId, nodes };
  });

  // Self-healing cleanup: prune any calendar note whose card no longer
  // exists (e.g. deleted from the board before this fix existed, or any
  // other path that removed a card without also clearing its note) — so
  // stale notification badges on the calendar can't linger forever.
  const cleanedCalendarNotes = {};
  Object.keys(calendarNotes).forEach((dateStr) => {
    const list = calendarNotes[dateStr] || [];
    const filtered = list.filter((note) => {
      const board = boards[note.boardId];
      const monthBoard = board && board.monthly && board.monthly[note.monthKey];
      return !!(monthBoard && monthBoard.cards && monthBoard.cards[note.cardId]);
    });
    if (filtered.length) cleanedCalendarNotes[dateStr] = filtered;
  });

  return { ...base, cardTypes, calendarNotes: cleanedCalendarNotes, boards, moodboards, moodboardOrder, mindmaps, mindmapOrder };
}

function useDebouncedSave(key, value, shared, ready, pendingRef) {
  const timer = useRef(null);
  useEffect(() => {
    if (!ready || !key) return;
    if (timer.current) clearTimeout(timer.current);
    if (pendingRef) pendingRef.current = true;
    timer.current = setTimeout(async () => {
      try {
        await window.storage.set(key, JSON.stringify(value), shared);
      } catch (e) {
        console.error("Gagal menyimpan:", e);
      } finally {
        if (pendingRef) pendingRef.current = false;
      }
    }, 400);
    return () => clearTimeout(timer.current);
  }, [key, value, shared, ready]);
}

function formatHoursMinutes(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} menit`;
  if (minutes === 0) return `${hours} jam`;
  return `${hours} jam ${minutes} menit`;
}

function getDurationInfo(card) {
  if (!card.duration) return null;
  if (!card.startedAt) return null; // masih di "Belum Dikerjakan" — timer belum aktif
  const { amount, unit } = card.duration;
  const due = card.startedAt + amount * UNIT_MS[unit];
  const remaining = due - Date.now();
  const label = `${amount} ${UNIT_LABEL[unit]}`;
  if (remaining <= 0) {
    return { text: `Terlambat ${formatHoursMinutes(Math.abs(remaining))} · target ${label}`, status: "overdue" };
  }
  const remText = `${formatHoursMinutes(remaining)} lagi`;
  const status = remaining <= DUE_SOON_MS ? "due_soon" : "ok";
  return { text: `${remText} · target ${label}`, status };
}

function collectUrgentCards(wsData) {
  const overdue = [];
  const dueSoon = [];
  const mk = currentMonthKey();
  wsData.boardOrder.forEach((bid) => {
    const board = wsData.boards[bid];
    if (!board) return;
    const monthBoard = board.monthly && board.monthly[mk];
    if (!monthBoard) return;
    monthBoard.columns.forEach((col) => {
      col.cardIds.forEach((cid) => {
        const card = monthBoard.cards[cid];
        if (!card || !card.duration) return;
        const info = getDurationInfo(card);
        if (!info) return;
        const item = { boardId: board.id, boardName: board.name, columnName: col.name, cardText: card.text, text: info.text };
        if (info.status === "overdue") overdue.push(item);
        else if (info.status === "due_soon") dueSoon.push(item);
      });
    });
  });
  return { overdue, dueSoon };
}

function sanitizeSheetName(name) {
  const cleaned = (name || "Papan").replace(/[\[\]\*\/\\\?:]/g, " ").trim();
  return cleaned.slice(0, 31) || "Papan";
}

function buildAndDownloadWorkbook(wsName, data) {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set();
  (data.boardOrder || []).forEach((bid) => {
    const board = data.boards[bid];
    if (!board || !board.monthly) return;
    const monthKeys = Object.keys(board.monthly).sort();
    monthKeys.forEach((mk) => {
      const monthBoard = board.monthly[mk];
      const rows = [];
      (monthBoard.columns || []).forEach((col) => {
        col.cardIds.forEach((cid) => {
          const card = monthBoard.cards[cid];
          if (!card) return;
          const info = getDurationInfo(card);
          rows.push({
            Kolom: col.name,
            "Jenis Kartu": card.cardType || "",
            Jumlah: Number(card.qty) > 0 ? Number(card.qty) : 1,
            Kartu: card.text,
            "Tim Terlibat": (card.involvedMembers || []).join(", "),
            "Durasi Target": card.duration ? `${card.duration.amount} ${UNIT_LABEL[card.duration.unit]}` : "",
            Status: info ? (info.status === "overdue" ? "Terlambat" : info.status === "due_soon" ? "Mendekati tenggat" : "Tepat waktu") : card.duration && !card.startedAt ? "Belum dimulai" : "",
            "Dibuat pada": formatCreatedDate(card.createdAt),
          });
        });
      });
      let sheetName = sanitizeSheetName(`${board.name} ${monthKeyLabel(mk)}`);
      let i = 2;
      while (usedNames.has(sheetName)) {
        sheetName = sanitizeSheetName(`${board.name} ${monthKeyLabel(mk)} ${i}`);
        i++;
      }
      usedNames.add(sheetName);
      const ws = XLSX.utils.json_to_sheet(
        rows.length ? rows : [{ Kolom: "", "Jenis Kartu": "", Jumlah: "", Kartu: "(belum ada kartu)", "Tim Terlibat": "", "Durasi Target": "", Status: "", "Dibuat pada": "" }]
      );
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });
  });
  if ((data.noteOrder || []).length) {
    const noteRows = data.noteOrder.map((nid) => {
      const n = data.notes[nid];
      return { Judul: n.title, Isi: n.content, Diperbarui: new Date(n.updatedAt).toLocaleString("id-ID") };
    });
    const ws2 = XLSX.utils.json_to_sheet(noteRows);
    XLSX.utils.book_append_sheet(wb, ws2, "Catatan");
  }
  if (wb.SheetNames.length === 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ Info: "Ruang ini masih kosong" }]), "Info");
  }
  const fileName = `${(wsName || "ruang").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-export.xlsx`;
  XLSX.writeFile(wb, fileName);
}

const RESPONSIVE_CSS = `
.rw-app[data-theme="light"] {
  --app-bg: #F4F4F5;
  --sidebar-bg: #171717;
  --sidebar-border: rgba(255,255,255,0.08);
  --surface: #FFFFFF;
  --surface-solid: #FFFFFF;
  --surface-strong: #FFFFFF;
  --card-border: #E4E4E7;
  --text-primary: #18181B;
  --text-muted: #71717A;
  --text-faint: #A1A1AA;
  --modal-bg: #FFFFFF;
  --modal-overlay: rgba(20,20,20,0.4);
  --input-bg: #FFFFFF;
  --input-border: #D4D4D8;
}
.rw-app[data-theme="dark"] {
  --app-bg: #181818;
  --sidebar-bg: #0d0d0d;
  --sidebar-border: rgba(255,255,255,0.07);
  --surface: #1f1f1f;
  --surface-solid: #232323;
  --surface-strong: #292929;
  --card-border: rgba(255,255,255,0.09);
  --text-primary: #EDEDED;
  --text-muted: #9A9A9A;
  --text-faint: #6B6B6B;
  --modal-bg: #1e1e1e;
  --modal-overlay: rgba(0,0,0,0.65);
  --input-bg: #262626;
  --input-border: rgba(255,255,255,0.14);
}
.rw-glass { backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }
.rw-sidebar { position: relative; transform: none; z-index: 30; }
.rw-topbar { display: none; }
.rw-backdrop { display: none; }
.rw-board-title { font-size: 26px; }
.rw-column { width: 270px; min-width: 270px; }
.rw-card-stack { scrollbar-width: thin; scrollbar-color: var(--card-border) transparent; }
.rw-card-stack::-webkit-scrollbar { width: 6px; }
.rw-card-stack::-webkit-scrollbar-track { background: transparent; }
.rw-card-stack::-webkit-scrollbar-thumb { background: var(--card-border); border-radius: 3px; }
.rw-card-stack::-webkit-scrollbar-thumb:hover { background: var(--text-faint); }
.rw-card {
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.rw-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 20px rgba(35,38,43,0.12);
}
.rw-card:active { cursor: grabbing; }
.rw-app button, .rw-app select, .rw-app input {
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease, box-shadow 0.15s ease;
}
.rw-app button:hover:not(:disabled) { opacity: 0.85; }
.rw-app button:active:not(:disabled) { opacity: 0.7; }
.rw-app *:focus-visible {
  outline: 2px solid #3B82F6;
  outline-offset: 2px;
}
.rw-app, .rw-app * {
  -webkit-tap-highlight-color: transparent;
}
.rw-calendar-day {
  -webkit-tap-highlight-color: transparent;
  -webkit-user-select: none;
  user-select: none;
  outline: none;
}
.rw-calendar-day:focus, .rw-calendar-day:focus-visible {
  outline: none;
}
.rw-collapsed-icon:hover {
  background: rgba(255,255,255,0.1) !important;
  border-color: rgba(255,255,255,0.28) !important;
  color: #fff !important;
}
@media (prefers-reduced-motion: reduce) {
  .rw-card, .rw-app button, .rw-app select, .rw-app input, .rw-sidebar { transition: none !important; }
  .rw-card:hover { transform: none; }
}
@media (max-width: 900px) {
  .rw-sidebar {
    position: fixed; top: 0; left: 0; height: 100vh; width: 82%; max-width: 300px;
    transform: translateX(-100%); transition: transform 0.25s ease; box-shadow: 2px 0 16px rgba(0,0,0,0.25);
  }
  .rw-sidebar.open { transform: translateX(0); }
  .rw-sidebar.collapsed { width: 82% !important; min-width: 0 !important; max-width: 300px !important; }
  .rw-collapse-btn { display: none !important; }
  .rw-topbar { display: flex; }
  .rw-main { padding: 16px !important; padding-top: 68px !important; }
  .rw-backdrop.open { display: block; position: fixed; inset: 0; background: rgba(20,20,20,0.45); z-index: 25; }
  .rw-columns-row { scroll-snap-type: x mandatory; }
  .rw-column { width: 84vw; min-width: 84vw; scroll-snap-align: start; }
  .rw-board-title { font-size: 21px; }
  .rw-annual-summary { position: static !important; max-height: none !important; width: 100% !important; max-width: 100% !important; }
  .rw-annual-layout { flex-direction: column; }
}
@media (max-width: 480px) {
  .rw-column { width: 90vw; min-width: 90vw; }
  .rw-duration-row { flex-wrap: wrap; }
}
.rw-annual-grid { grid-template-columns: 1fr; }
@media (min-width: 560px) {
  .rw-annual-grid { grid-template-columns: repeat(2, 1fr); }
}
@media (min-width: 1080px) {
  .rw-annual-grid { grid-template-columns: repeat(3, 1fr); }
}
@media (min-width: 1400px) {
  .rw-annual-grid { grid-template-columns: repeat(4, 1fr); }
}
.rw-app.fullscreen-mode .rw-sidebar { display: none !important; }
.rw-app.fullscreen-mode .rw-backdrop { display: none !important; }
.rw-app.fullscreen-mode .rw-topbar { display: none !important; }
.rw-app.fullscreen-mode .rw-main { padding-top: 28px !important; }
@media (max-width: 900px) {
  .rw-app.fullscreen-mode .rw-main { padding: 16px !important; }
}
`;

// Looks up which column currently holds a card inside one month's board —
// used so calendar notes can toggle/locate the card they're linked to
// without needing to remember its column (which can change as it moves).
function findCardLocation(board, monthKey, cardId) {
  const monthBoard = getMonthBoard(board, monthKey);
  for (const col of monthBoard.columns) {
    if (col.cardIds.includes(cardId)) return { colId: col.id, card: monthBoard.cards[cardId] };
  }
  return null;
}

function LogoMark({ size = 22 }) {
  return <img src="/logo-mark.png" width={size} height={size} alt="Kanban" style={{ objectFit: "contain", flexShrink: 0, display: "block" }} />;
}

export default function RuangWorkspace() {
  // ---- Portal / auth state ----
  const [authReady, setAuthReady] = useState(false);
  const [hasAccounts, setHasAccounts] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [showAccountPanel, setShowAccountPanel] = useState(false);
  const [newAccUsername, setNewAccUsername] = useState("");
  const [newAccPassword, setNewAccPassword] = useState("");
  const [newAccRole, setNewAccRole] = useState("operator");
  const [accountError, setAccountError] = useState("");
  const [editingAccount, setEditingAccount] = useState(null); // username currently being edited
  const [editAccUsername, setEditAccUsername] = useState("");
  const [editAccPassword, setEditAccPassword] = useState("");
  const [editAccError, setEditAccError] = useState("");
  const [editAccRole, setEditAccRole] = useState("operator");

  // ---- Pengajuan (form dari luar tim media) ----
  const [requests, setRequests] = useState([]);
  const [intakeConfig, setIntakeConfig] = useState(null);
  const [requestsRefreshing, setRequestsRefreshing] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const isSubmitter = currentUser?.role === "submitter";
  const isStaff = !!currentUser && !isSubmitter;

  // ---- Workspace state ----
  const [workspaces, setWorkspaces] = useState(null);
  const [activeWsId, setActiveWsId] = useState(null);
  const [wsData, setWsData] = useState(null);
  const [ready, setReady] = useState(false);
  const [dragCard, setDragCard] = useState(null);
  const [showAddWs, setShowAddWs] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [newWsMode, setNewWsMode] = useState("personal");
  const [newWsRoster, setNewWsRoster] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [allUsernames, setAllUsernames] = useState([]);
  const [rosterPanelWsId, setRosterPanelWsId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [theme, setTheme] = useState("dark");
  const [, forceTick] = useState(0);
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [isStandaloneMode, setIsStandaloneMode] = useState(false);
  const [showIosInstallHint, setShowIosInstallHint] = useState(false);
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const appRef = useRef(null);

  // Keep our fullscreen UI state (sidebar hidden, main expanded) in sync if
  // the person exits native fullscreen a way we didn't trigger — e.g.
  // pressing Esc, or the browser's own fullscreen exit control.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleFsChange = () => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) setIsFullscreen(false);
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
    };
  }, []);

  // Toggles a full-screen workspace view: the sidebar (and mobile topbar) are
  // hidden so the board/moodboard/mind map gets the entire screen. Also asks
  // the browser for real fullscreen (hides the address bar on phones/tablets)
  // when that API is available — but the in-app layout change still applies
  // even where the native API is unsupported or blocked (e.g. iOS Safari).
  const toggleFullscreen = async () => {
    const el = appRef.current;
    const goingFullscreen = !isFullscreen;
    try {
      if (goingFullscreen) {
        if (el?.requestFullscreen) await el.requestFullscreen();
        else if (el?.webkitRequestFullscreen) el.webkitRequestFullscreen();
      } else if (document.fullscreenElement || document.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      }
    } catch (e) {
      // Ignore — fall through and still flip the in-app layout below.
    }
    setIsFullscreen(goingFullscreen);
    if (goingFullscreen) setSidebarOpen(false);
  };

  const requestConfirm = (message, onConfirm, options) =>
    setConfirmDialog({ message, onConfirm, confirmLabel: options?.confirmLabel, onCancel: options?.onCancel });

  // Register the service worker (needed for the "install to phone" / PWA
  // prompt) and listen for the browser's install-availability signals.
  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const standalone = window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true;
    setIsStandaloneMode(!!standalone);
    setIsIOSDevice(/iphone|ipad|ipod/i.test(window.navigator.userAgent || ""));

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const handleAppInstalled = () => {
      setInstallPromptEvent(null);
      setIsStandaloneMode(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  // Track desktop-vs-mobile viewport so the collapsed icon-rail sidebar
  // (a desktop convenience) never renders on the phone-sized off-canvas
  // drawer, even if the collapse preference was saved from a desktop session.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 901px)");
    const update = () => setIsDesktopViewport(mq.matches);
    update();
    if (mq.addEventListener) mq.addEventListener("change", update);
    else mq.addListener(update);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", update);
      else mq.removeListener(update);
    };
  }, []);

  const canShowInstallButton = !isStandaloneMode && (!!installPromptEvent || isIOSDevice);
  const handleInstallClick = async () => {
    if (installPromptEvent) {
      installPromptEvent.prompt();
      try {
        await installPromptEvent.userChoice;
      } catch (e) {}
      setInstallPromptEvent(null);
    } else if (isIOSDevice) {
      setShowIosInstallHint(true);
    }
  };

  // Load the roster of registered usernames once logged in (used for tagging
  // "anggota terlibat" and for building/managing team workspace rosters).
  useEffect(() => {
    if (!currentUser) return;
    (async () => {
      try {
        const res = await fetch("/api/auth/usernames", { credentials: "include" });
        const data = await res.json();
        if (res.ok) setAllUsernames(data.usernames || []);
      } catch (e) {}
    })();
  }, [currentUser?.username]);

  // Load saved theme preference once logged in, and persist changes
  useEffect(() => {
    if (!currentUser) return;
    (async () => {
      try {
        const res = await window.storage.get("ruang-theme-pref", false);
        if (res && (res.value === "light" || res.value === "dark")) setTheme(res.value);
      } catch (e) {}
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.username]);

  const toggleTheme = () => {
    setTheme((t) => {
      const next = t === "light" ? "dark" : "light";
      window.storage.set("ruang-theme-pref", next, false).catch(() => {});
      return next;
    });
  };

  // Load saved sidebar collapse preference once logged in, and persist changes
  useEffect(() => {
    if (!currentUser) return;
    (async () => {
      try {
        const res = await window.storage.get("ruang-sidebar-collapsed", false);
        if (res && typeof res.value === "boolean") setSidebarCollapsed(res.value);
      } catch (e) {}
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.username]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((c) => {
      const next = !c;
      window.storage.set("ruang-sidebar-collapsed", next, false).catch(() => {});
      return next;
    });
  };

  useEffect(() => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@500;600&display=swap";
    document.head.appendChild(link);
  }, []);

  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  // Check session + whether any account exists yet
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/bootstrap", { credentials: "include" });
        const data = await res.json();
        setHasAccounts(!!data.hasAccounts);
        setCurrentUser(data.user || null);
      } catch (e) {
        setHasAccounts(false);
        setCurrentUser(null);
      }
      setAuthReady(true);
    })();
  }, []);

  // Load workspace indices once logged in (akun submitter tidak punya ruang kerja)
  useEffect(() => {
    if (!currentUser || currentUser.role === "submitter") return;
    (async () => {
      let personal = [];
      let shared = [];
      try {
        const res = await window.storage.get(PERSONAL_INDEX_KEY, false);
        if (res && res.value) personal = JSON.parse(res.value);
      } catch (e) {}
      try {
        const res = await window.storage.get(SHARED_INDEX_KEY, true);
        if (res && res.value) shared = JSON.parse(res.value);
      } catch (e) {}

      let list = [...personal, ...shared.filter((ws) => currentUser.role === "admin" || (ws.allowedMembers || []).includes(currentUser.username))];
      if (list.length === 0) {
        const id = uid();
        const entry = { id, name: "Ruang Pertama", mode: "personal" };
        list = [entry];
        try {
          await window.storage.set(PERSONAL_INDEX_KEY, JSON.stringify([entry]), false);
          await window.storage.set(dataKey(id), JSON.stringify(sampleWorkspaceData()), false);
        } catch (e) {}
      }
      setWorkspaces(list);
      setActiveWsId(list[0].id);
      setReady(true);
    })();
  }, [currentUser]);

  useEffect(() => {
    if (!activeWsId || !workspaces) return;
    const ws = workspaces.find((w) => w.id === activeWsId);
    if (!ws) return;
    setWsData(null); // clear immediately so the debounced save below can't pair stale data with the new workspace's key
    (async () => {
      try {
        const res = await window.storage.get(dataKey(ws.id), ws.mode === "team");
        setWsData(normalizeWsData(res && res.value ? JSON.parse(res.value) : null));
      } catch (e) {
        setWsData(normalizeWsData(null));
      }
    })();
  }, [activeWsId, workspaces]);

  const activeWs = workspaces ? workspaces.find((w) => w.id === activeWsId) : null;
  const saveInFlightRef = useRef(false);
  useDebouncedSave(activeWs ? dataKey(activeWs.id) : null, wsData, activeWs?.mode === "team", ready && !!wsData, saveInFlightRef);

  // Polling ringan setiap 30 detik: mengambil data terbaru (berguna terutama
  // untuk ruang tim yang diedit banyak orang) tanpa pernah mengosongkan
  // wsData — jadi tidak ada layar "Memuat..." berkedip. Diskip kalau ada
  // penyimpanan lokal yang sedang berjalan, dan tidak memicu render sama
  // sekali kalau ternyata datanya tidak berubah.
  useEffect(() => {
    if (!activeWs || !ready) return;
    const interval = setInterval(async () => {
      if (saveInFlightRef.current) return;
      try {
        const res = await window.storage.get(dataKey(activeWs.id), activeWs.mode === "team");
        const fresh = normalizeWsData(res && res.value ? JSON.parse(res.value) : null);
        setWsData((current) => {
          if (!current || saveInFlightRef.current) return current;
          return JSON.stringify(fresh) === JSON.stringify(current) ? current : fresh;
        });
      } catch (e) {}
    }, 30000);
    return () => clearInterval(interval);
  }, [activeWs?.id, activeWs?.mode, ready]);

  // ---- Pengajuan masuk (admin & operator) ----
  const loadRequests = async () => {
    try {
      const res = await fetch("/api/requests", { credentials: "include" });
      const data = await res.json();
      if (res.ok) {
        setRequests(data.requests || []);
        setIntakeConfig(data.config || null);
      }
    } catch (e) {}
  };

  const refreshRequests = async () => {
    setRequestsRefreshing(true);
    await loadRequests();
    setRequestsRefreshing(false);
  };

  useEffect(() => {
    if (!isStaff) return;
    loadRequests();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") loadRequests();
    }, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff, currentUser?.username]);

  // Pengajuan baru otomatis dimasukkan sebagai kartu ke kolom pertama papan
  // penerima, oleh klien admin/operator mana pun yang sedang membuka ruang
  // penerima. Pengajuan baru ditandai "sudah masuk" ke server SETELAH
  // penyimpanan ruang selesai, supaya tidak ada kartu yang hilang di tengah jalan.
  const ingestingRef = useRef(false);
  useEffect(() => {
    if (!isStaff || !ready || !wsData || !activeWs || !intakeConfig) return;
    if (activeWs.id !== intakeConfig.workspaceId) return;
    if (!wsData.boards[intakeConfig.boardId]) return;
    const pending = requests.filter((r) => !r.ingested && !r.cancelledAt);
    if (!pending.length || ingestingRef.current) return;
    ingestingRef.current = true;
    (async () => {
      try {
        const boardId = intakeConfig.boardId;
        const monthKey = currentMonthKey();
        setWsData((d) => (d ? applyRequestsToBoard(d, boardId, monthKey, pending) : d));
        await new Promise((resolve) => setTimeout(resolve, 900));
        for (let i = 0; i < 30 && saveInFlightRef.current; i++) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        const res = await fetch("/api/requests/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ workspaceId: intakeConfig.workspaceId, boardId, items: pending.map((r) => ({ id: r.id, monthKey })) }),
        });
        if (res.ok) await loadRequests();
      } catch (e) {
        console.error("Gagal memasukkan pengajuan ke papan:", e);
      } finally {
        ingestingRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, intakeConfig, wsData, activeWs?.id, ready, isStaff]);

  // Pengajuan yang dibatalkan submitter: kartunya dihapus dari papan penerima oleh
  // klien admin/operator yang sedang membuka ruang tersebut (kartu yang sudah
  // di kolom selesai tidak disentuh). Hook ini harus berada sebelum return awal.
  useEffect(() => {
    if (!isStaff || !ready || !wsData || !activeWs || !intakeConfig) return;
    if (activeWs.id !== intakeConfig.workspaceId || !wsData.boards[intakeConfig.boardId]) return;
    const targets = [];
    for (const r of requests) {
      if (!r.cancelledAt || !r.ingested) continue;
      const loc = locateRequestCard(wsData, r, intakeConfig.boardId);
      if (loc && !(loc.columnIndex >= 2)) targets.push(loc);
    }
    if (!targets.length) return;
    setWsData((d) => {
      if (!d) return d;
      let next = d;
      for (const t of targets) {
        const board = next.boards[t.boardId];
        const mb = board && board.monthly && board.monthly[t.monthKey];
        if (!mb || !mb.cards || !mb.cards[t.cardId]) continue;
        const cards = { ...mb.cards };
        delete cards[t.cardId];
        const columns = (mb.columns || []).map((c) => ({ ...c, cardIds: c.cardIds.filter((id) => id !== t.cardId) }));
        let calendarNotes = next.calendarNotes;
        if (calendarNotes) {
          calendarNotes = { ...calendarNotes };
          Object.keys(calendarNotes).forEach((dateStr) => {
            const kept = calendarNotes[dateStr].filter((n) => !(n.boardId === t.boardId && n.monthKey === t.monthKey && n.cardId === t.cardId));
            if (kept.length) calendarNotes[dateStr] = kept;
            else delete calendarNotes[dateStr];
          });
        }
        next = { ...next, calendarNotes, boards: { ...next.boards, [t.boardId]: { ...board, monthly: { ...board.monthly, [t.monthKey]: { ...mb, cards, columns } } } } };
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, intakeConfig, wsData, activeWs?.id, ready, isStaff]);

  // Pengajuan yang diedit submitter (hanya bisa selama masih "Menunggu"): salin isian
  // terbarunya ke kartu di papan penerima. Kartu yang sudah diterima/dikerjakan tidak diubah.
  useEffect(() => {
    if (!isStaff || !ready || !wsData || !activeWs || !intakeConfig) return;
    if (activeWs.id !== intakeConfig.workspaceId || !wsData.boards[intakeConfig.boardId]) return;
    const targets = [];
    for (const r of requests) {
      if (!r.ingested || r.cancelledAt || !r.rev) continue;
      const loc = locateRequestCard(wsData, r, intakeConfig.boardId);
      if (!loc || (Number(loc.card.requestRev) || 0) >= r.rev) continue;
      if ((loc.card.involvedMembers || []).length > 0 || loc.columnIndex > 0) continue;
      targets.push({ loc, r });
    }
    if (!targets.length) return;
    setWsData((d) => {
      if (!d) return d;
      let next = d;
      for (const { loc, r } of targets) {
        const board = next.boards[loc.boardId];
        const mb = board && board.monthly && board.monthly[loc.monthKey];
        const card = mb && mb.cards && mb.cards[loc.cardId];
        if (!card || (Number(card.requestRev) || 0) >= r.rev) continue;
        const fresh = buildCardFromRequest(r, next.cardTypes);
        const updated = {
          ...card,
          text: fresh.text,
          cardType: fresh.cardType,
          qty: fresh.qty,
          priority: fresh.priority,
          description: fresh.description,
          neededBy: fresh.neededBy,
          link: fresh.link,
          requestRev: r.rev,
        };
        if (fresh.neededBy !== (card.neededBy || "")) updated.duration = fresh.duration;
        next = { ...next, boards: { ...next.boards, [loc.boardId]: { ...board, monthly: { ...board.monthly, [loc.monthKey]: { ...mb, cards: { ...mb.cards, [loc.cardId]: updated } } } } } };
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, intakeConfig, wsData, activeWs?.id, ready, isStaff]);

  // ---- Auth actions ----
  const handleCreateFirstAdmin = async () => {
    const uname = loginUsername.trim();
    if (!uname || !loginPassword) {
      setLoginError("Isi username dan kata sandi.");
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: uname, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || "Gagal membuat akun.");
        return;
      }
      setCurrentUser(data.user);
      setHasAccounts(true);
      setLoginUsername("");
      setLoginPassword("");
      setLoginError("");
    } catch (e) {
      setLoginError("Tidak bisa terhubung ke server.");
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async () => {
    const uname = loginUsername.trim();
    if (!uname || !loginPassword) {
      setLoginError("Isi username dan kata sandi.");
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: uname, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || "Username atau kata sandi salah.");
        return;
      }
      setCurrentUser(data.user);
      setLoginUsername("");
      setLoginPassword("");
      setLoginError("");
    } catch (e) {
      setLoginError("Tidak bisa terhubung ke server.");
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch (e) {}
    setCurrentUser(null);
    setWorkspaces(null);
    setActiveWsId(null);
    setWsData(null);
    setReady(false);
  };

  const loadAccounts = async () => {
    try {
      const res = await fetch("/api/auth/accounts", { credentials: "include" });
      const data = await res.json();
      if (res.ok) setAccounts(data.accounts || []);
    } catch (e) {}
  };

  const handleAddAccount = async () => {
    const uname = newAccUsername.trim();
    if (!uname || !newAccPassword) {
      setAccountError("Isi username dan kata sandi.");
      return;
    }
    try {
      const res = await fetch("/api/auth/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: uname, password: newAccPassword, role: newAccRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAccountError(data.error || "Gagal menambah akun.");
        return;
      }
      await loadAccounts();
      setNewAccUsername("");
      setNewAccPassword("");
      setNewAccRole("operator");
      setAccountError("");
    } catch (e) {
      setAccountError("Tidak bisa terhubung ke server.");
    }
  };

  const performDeleteAccount = async (username) => {
    try {
      await fetch(`/api/auth/accounts/${encodeURIComponent(username)}`, { method: "DELETE", credentials: "include" });
    } catch (e) {}
    await loadAccounts();
    if (currentUser?.username === username) handleLogout();
  };

  const startEditAccount = (username) => {
    setEditingAccount(username);
    setEditAccUsername(username);
    setEditAccRole((accounts.find((a) => a.username === username) || {}).role || "operator");
    setEditAccPassword("");
    setEditAccError("");
  };

  const cancelEditAccount = () => {
    setEditingAccount(null);
    setEditAccUsername("");
    setEditAccPassword("");
    setEditAccError("");
  };

  const handleSaveEditAccount = async () => {
    const oldUsername = editingAccount;
    const uname = editAccUsername.trim();
    if (!uname) {
      setEditAccError("Username tidak boleh kosong.");
      return;
    }
    try {
      const res = await fetch(`/api/auth/accounts/${encodeURIComponent(oldUsername)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ newUsername: uname, newPassword: editAccPassword, newRole: editAccRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditAccError(data.error || "Gagal menyimpan perubahan.");
        return;
      }
      if (currentUser?.username === oldUsername && uname !== oldUsername) {
        setCurrentUser((u) => ({ ...u, username: uname }));
      }
      await loadAccounts();
      cancelEditAccount();
    } catch (e) {
      setEditAccError("Tidak bisa terhubung ke server.");
    }
  };

  useEffect(() => {
    if (currentUser?.role === "admin" && showAccountPanel) loadAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAccountPanel, currentUser?.username]);

  // ---- Workspace CRUD ----
  const createWorkspace = async () => {
    const name = newWsName.trim() || "Ruang Baru";
    const id = uid();
    const mode = newWsMode;
    const allowedMembers = mode === "team" ? Array.from(new Set([...newWsRoster, currentUser.username])) : undefined;
    const entry = mode === "team" ? { id, name, mode, allowedMembers } : { id, name, mode };
    const empty = emptyWorkspaceData();
    try {
      await window.storage.set(dataKey(id), JSON.stringify(empty), mode === "team");
      if (mode === "team") {
        const res = await window.storage.get(SHARED_INDEX_KEY, true).catch(() => null);
        const current = res && res.value ? JSON.parse(res.value) : [];
        await window.storage.set(SHARED_INDEX_KEY, JSON.stringify([...current, entry]), true);
      } else {
        const res = await window.storage.get(PERSONAL_INDEX_KEY, false).catch(() => null);
        const current = res && res.value ? JSON.parse(res.value) : [];
        await window.storage.set(PERSONAL_INDEX_KEY, JSON.stringify([...current, entry]), false);
      }
    } catch (e) {
      console.error("Gagal membuat ruang:", e);
    }
    setWorkspaces((w) => [...w, entry]);
    setActiveWsId(id);
    setShowAddWs(false);
    setNewWsName("");
    setNewWsMode("personal");
    setNewWsRoster([]);
  };

  const updateWorkspaceRoster = async (ws, nextRoster) => {
    try {
      const res = await window.storage.get(SHARED_INDEX_KEY, true).catch(() => null);
      const current = res && res.value ? JSON.parse(res.value) : [];
      const updated = current.map((w) => (w.id === ws.id ? { ...w, allowedMembers: nextRoster } : w));
      await window.storage.set(SHARED_INDEX_KEY, JSON.stringify(updated), true);
    } catch (e) {
      console.error("Gagal memperbarui anggota ruang:", e);
    }
    setWorkspaces((list) => list.map((w) => (w.id === ws.id ? { ...w, allowedMembers: nextRoster } : w)));
  };

  const performDeleteWorkspace = async (ws) => {
    try {
      if (ws.mode === "team") {
        const res = await window.storage.get(SHARED_INDEX_KEY, true).catch(() => null);
        const current = res && res.value ? JSON.parse(res.value) : [];
        await window.storage.set(SHARED_INDEX_KEY, JSON.stringify(current.filter((w) => w.id !== ws.id)), true);
        await window.storage.delete(dataKey(ws.id), true).catch(() => {});
      } else {
        const res = await window.storage.get(PERSONAL_INDEX_KEY, false).catch(() => null);
        const current = res && res.value ? JSON.parse(res.value) : [];
        await window.storage.set(PERSONAL_INDEX_KEY, JSON.stringify(current.filter((w) => w.id !== ws.id)), false);
        await window.storage.delete(dataKey(ws.id), false).catch(() => {});
      }
    } catch (e) {
      console.error("Gagal menghapus ruang:", e);
    }
    setWorkspaces((list) => {
      const next = list.filter((w) => w.id !== ws.id);
      if (activeWsId === ws.id && next.length) setActiveWsId(next[0].id);
      return next;
    });
  };

  const requestDeleteWorkspace = (ws) => {
    requestConfirm(`Hapus ruang "${ws.name}"? Semua papan dan catatan di dalamnya akan ikut terhapus.`, () => performDeleteWorkspace(ws));
  };

  const exportWorkspaceById = async (ws) => {
    let data;
    if (ws.id === activeWsId && wsData) {
      data = wsData;
    } else {
      try {
        const res = await window.storage.get(dataKey(ws.id), ws.mode === "team");
        data = normalizeWsData(res && res.value ? JSON.parse(res.value) : null);
      } catch (e) {
        data = normalizeWsData(null);
      }
    }
    buildAndDownloadWorkbook(ws.name, data);
  };

  // ================= RENDER: loading / auth screens =================
  if (!authReady) {
    return (
      <div style={styles.loadingWrap}>
        <style>{RESPONSIVE_CSS}</style>
        <div style={styles.loadingText}>Memuat portal…</div>
      </div>
    );
  }

  if (!hasAccounts) {
    return (
      <AuthScreen
        mode="setup"
        username={loginUsername}
        password={loginPassword}
        error={loginError}
        submitting={authSubmitting}
        setUsername={setLoginUsername}
        setPassword={setLoginPassword}
        onSubmit={handleCreateFirstAdmin}
      />
    );
  }

  if (!currentUser) {
    return (
      <AuthScreen
        mode="login"
        username={loginUsername}
        password={loginPassword}
        error={loginError}
        submitting={authSubmitting}
        setUsername={setLoginUsername}
        setPassword={setLoginPassword}
        onSubmit={handleLogin}
      />
    );
  }

  if (currentUser.role === "submitter") {
    return (
      <div className="rw-app" data-theme={theme} style={{ ...styles.app, display: "block", height: "auto", minHeight: "100vh" }}>
        <style>{RESPONSIVE_CSS}</style>
        <SubmitterPortal user={currentUser} theme={theme} onToggleTheme={toggleTheme} onLogout={handleLogout} fallbackCardTypes={DEFAULT_CARD_TYPES} />
      </div>
    );
  }

  if (!workspaces || !wsData) {
    return (
      <div style={styles.loadingWrap}>
        <style>{RESPONSIVE_CSS}</style>
        <div style={styles.loadingText}>Memuat ruang kerja…</div>
      </div>
    );
  }

  // ================= RENDER: main portal app =================
  const isAdmin = currentUser.role === "admin";
  const activeBoard = wsData.active.type === "board" ? wsData.boards[wsData.active.id] : null;
  const activeNote = wsData.active.type === "note" ? wsData.notes[wsData.active.id] : null;
  const activeInsight = wsData.active.type === "insight";
  const activeCalendar = wsData.active.type === "calendar";
  const activeMoodboard = wsData.active.type === "moodboard" ? wsData.moodboards[wsData.active.id] : null;
  const activeMindmap = wsData.active.type === "mindmap" ? wsData.mindmaps[wsData.active.id] : null;
  const currentTitle = activeBoard
    ? activeBoard.name
    : activeNote
    ? activeNote.title || "Tanpa judul"
    : activeInsight
    ? "Insight"
    : activeCalendar
    ? "Kalender"
    : activeMoodboard
    ? activeMoodboard.title || "Moodboard"
    : activeMindmap
    ? activeMindmap.title || "Mind Map"
    : "Kanban YISS";
  const { overdue, dueSoon } = collectUrgentCards(wsData);
  const urgentCount = overdue.length + dueSoon.length;

  const setActive = (active) => {
    setInboxOpen(false);
    setWsData((d) => ({ ...d, active }));
  };
  const closeSidebar = () => setSidebarOpen(false);

  // ---- Pengajuan: ruang/papan penerima, terima pekerjaan, badge ----
  const localIsIntake = !!intakeConfig && activeWs?.id === intakeConfig.workspaceId && !!wsData.boards[intakeConfig.boardId];
  const displayIntake = localIsIntake
    ? { ...intakeConfig, workspaceName: activeWs.name, boardName: wsData.boards[intakeConfig.boardId].name }
    : intakeConfig;
  const progressOf = (r) => (localIsIntake ? deriveProgress(r, wsData, intakeConfig.boardId) : r.progress);
  const inboxCount = requests.filter((r) => progressGroup(progressOf(r)) === "waiting").length;
  const intakeBoardIdHere = intakeConfig && activeWs && intakeConfig.workspaceId === activeWs.id ? intakeConfig.boardId : null;

  const infoDialog = (message) => requestConfirm(message, () => {}, { confirmLabel: "Mengerti" });

  const setIntakeBoard = async (boardId) => {
    const board = wsData.boards[boardId];
    if (!board || !activeWs) return;
    try {
      const res = await fetch("/api/requests/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ workspaceId: activeWs.id, boardId, workspaceName: activeWs.name, boardName: board.name }),
      });
      const data = await res.json();
      if (!res.ok) {
        infoDialog(data.error || "Gagal mengatur papan penerima.");
        return;
      }
      setIntakeConfig(data.config);
      await loadRequests();
    } catch (e) {
      infoDialog("Tidak bisa terhubung ke server.");
    }
  };

  // Menerima pekerjaan = menambahkan diri ke "Tim terlibat" pada kartunya.
  const toggleAccept = (boardId, monthKey, cardId) => {
    const me = currentUser.username;
    patchMonthBoard(boardId, monthKey, (mb) => {
      const card = mb.cards[cardId];
      if (!card) return null;
      const cur = card.involvedMembers || [];
      const next = cur.includes(me) ? cur.filter((m) => m !== me) : [...cur, me];
      return { ...mb, cards: { ...mb.cards, [cardId]: { ...card, involvedMembers: next } } };
    });
    // Status di sisi pengaju dibaca dari data tersimpan; muat ulang setelah tersimpan.
    setTimeout(loadRequests, 1800);
  };

  const acceptFromInbox = (r) => {
    const loc = locateRequestCard(wsData, r, intakeConfig && intakeConfig.boardId);
    if (loc) toggleAccept(loc.boardId, loc.monthKey, loc.cardId);
  };

  const openIntakeWorkspace = () => {
    if (!intakeConfig) return;
    if (!workspaces.some((w) => w.id === intakeConfig.workspaceId)) {
      infoDialog("Kamu belum terdaftar di ruang penerima pengajuan. Minta admin menambahkanmu ke anggota ruang tersebut.");
      return;
    }
    setActiveWsId(intakeConfig.workspaceId);
  };

  // "Tim terlibat" now draws from real portal accounts: the approved
  // roster for team workspaces, or every registered account for personal ones.
  const availableMembers = activeWs?.mode === "team" ? activeWs.allowedMembers || [] : allUsernames;

  const addCardType = (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setWsData((d) => (d.cardTypes.includes(trimmed) ? d : { ...d, cardTypes: [...d.cardTypes, trimmed] }));
  };

  // Renaming/deleting a "jenis kartu" touches every card across every board
  // and every month that currently uses it, not just the master list — so
  // both walk the full boards/monthly/cards tree and patch matches in place.
  const renameCardType = (oldName, newName) => {
    const trimmed = (newName || "").trim();
    if (!trimmed || trimmed === oldName) return;
    setWsData((d) => {
      const mergesIntoExisting = d.cardTypes.includes(trimmed);
      const nextCardTypes = mergesIntoExisting ? d.cardTypes.filter((t) => t !== oldName) : d.cardTypes.map((t) => (t === oldName ? trimmed : t));
      const nextBoards = {};
      for (const [bid, board] of Object.entries(d.boards)) {
        let boardChanged = false;
        const nextMonthly = { ...(board.monthly || {}) };
        for (const [mk, mb] of Object.entries(board.monthly || {})) {
          let monthChanged = false;
          const nextCards = { ...mb.cards };
          for (const [cid, card] of Object.entries(mb.cards)) {
            if (card.cardType === oldName) {
              nextCards[cid] = { ...card, cardType: trimmed };
              monthChanged = true;
            }
          }
          if (monthChanged) {
            nextMonthly[mk] = { ...mb, cards: nextCards };
            boardChanged = true;
          }
        }
        nextBoards[bid] = boardChanged ? { ...board, monthly: nextMonthly } : board;
      }
      return { ...d, cardTypes: nextCardTypes, boards: nextBoards };
    });
  };

  const deleteCardType = (name) => {
    setWsData((d) => {
      const nextCardTypes = d.cardTypes.filter((t) => t !== name);
      const nextBoards = {};
      for (const [bid, board] of Object.entries(d.boards)) {
        let boardChanged = false;
        const nextMonthly = { ...(board.monthly || {}) };
        for (const [mk, mb] of Object.entries(board.monthly || {})) {
          let monthChanged = false;
          const nextCards = { ...mb.cards };
          for (const [cid, card] of Object.entries(mb.cards)) {
            if (card.cardType === name) {
              nextCards[cid] = { ...card, cardType: "" };
              monthChanged = true;
            }
          }
          if (monthChanged) {
            nextMonthly[mk] = { ...mb, cards: nextCards };
            boardChanged = true;
          }
        }
        nextBoards[bid] = boardChanged ? { ...board, monthly: nextMonthly } : board;
      }
      return { ...d, cardTypes: nextCardTypes, boards: nextBoards };
    });
  };

  // ---- Board actions (semua beroperasi pada bulan yang sedang dilihat) ----
  const addBoard = () => {
    const id = uid();
    setWsData((d) => ({
      ...d,
      boards: {
        ...d.boards,
        [id]: {
          id,
          name: "Papan Baru",
          monthly: { [currentMonthKey()]: { columns: defaultColumnsTemplate(), cards: {} } },
        },
      },
      boardOrder: [...d.boardOrder, id],
      active: { type: "board", id },
    }));
  };

  const deleteBoard = (id) => {
    setWsData((d) => {
      const boards = { ...d.boards };
      delete boards[id];
      const boardOrder = d.boardOrder.filter((b) => b !== id);
      const active =
        d.active.type === "board" && d.active.id === id
          ? boardOrder.length
            ? { type: "board", id: boardOrder[0] }
            : { type: "none" }
          : d.active;
      return { ...d, boards, boardOrder, active };
    });
  };

  const renameBoard = (id, name) => {
    setWsData((d) => ({ ...d, boards: { ...d.boards, [id]: { ...d.boards[id], name } } }));
  };

  // Small helper so every month-scoped mutation shares the same "read this
  // month's bucket (or a fresh one), patch it, write it back" shape.
  const patchMonthBoard = (boardId, monthKey, updater) => {
    setWsData((d) => {
      const board = d.boards[boardId];
      if (!board) return d;
      const monthBoard = getMonthBoard(board, monthKey);
      const updatedMonthBoard = updater(monthBoard);
      if (updatedMonthBoard === null) return d;
      return { ...d, boards: { ...d.boards, [boardId]: { ...board, monthly: { ...(board.monthly || {}), [monthKey]: updatedMonthBoard } } } };
    });
  };

  // Returns the new card's id synchronously (the id is minted before the
  // state update, not inside it) so callers — like the calendar sync — can
  // immediately remember which card they just created.
  const addCard = (boardId, monthKey, colId, text, duration, involvedMembers, cardType, qty, createdAt, rab, fromCalendar) => {
    const finalText = (text && text.trim()) || cardType || "Kartu Baru";
    const finalQty = Number(qty) > 0 ? Number(qty) : 1;
    const finalCreatedAt = Number(createdAt) > 0 ? Number(createdAt) : Date.now();
    const finalRab = Number(rab) > 0 ? Number(rab) : undefined;
    const newId = uid();
    const newCard = { id: newId, text: finalText, createdAt: finalCreatedAt, duration: duration || null, involvedMembers: involvedMembers || [], cardType: cardType || "", qty: finalQty, checked: false, priority: false, rab: finalRab, fromCalendar: !!fromCalendar };
    patchMonthBoard(boardId, monthKey, (mb) => {
      // Falls back to the first column if colId doesn't match anything in
      // this month's bucket (e.g. a calendar note aimed at a month that's
      // never been opened before) — so the card never silently disappears.
      const targetColId = mb.columns.some((c) => c.id === colId) ? colId : mb.columns[0] && mb.columns[0].id;
      return {
        ...mb,
        cards: { ...mb.cards, [newId]: newCard },
        // Kartu baru selalu ditaruh paling atas kolom — kartu lama otomatis turun.
        columns: mb.columns.map((c) => (c.id === targetColId ? { ...c, cardIds: [newId, ...c.cardIds] } : c)),
      };
    });
    return newId;
  };

  // Removes the card from whichever column currently holds it, so callers
  // (including calendar notes) don't need to track its column separately.
  // Also scrubs any calendar-note references to this card in the same update,
  // so deleting a card on the board doesn't leave a stale notification badge
  // behind on the calendar.
  const deleteCard = (boardId, monthKey, cardId) => {
    setWsData((d) => {
      const board = d.boards[boardId];
      if (!board) return d;
      const monthBoard = getMonthBoard(board, monthKey);
      const cards = { ...monthBoard.cards };
      delete cards[cardId];
      const updatedMonthBoard = { ...monthBoard, cards, columns: monthBoard.columns.map((c) => ({ ...c, cardIds: c.cardIds.filter((id) => id !== cardId) })) };
      const boards = { ...d.boards, [boardId]: { ...board, monthly: { ...(board.monthly || {}), [monthKey]: updatedMonthBoard } } };

      let calendarNotes = d.calendarNotes;
      Object.keys(calendarNotes || {}).forEach((dateStr) => {
        const list = calendarNotes[dateStr];
        const filtered = list.filter((n) => !(n.boardId === boardId && n.monthKey === monthKey && n.cardId === cardId));
        if (filtered.length !== list.length) {
          if (calendarNotes === d.calendarNotes) calendarNotes = { ...calendarNotes };
          if (filtered.length) calendarNotes[dateStr] = filtered;
          else delete calendarNotes[dateStr];
        }
      });

      return { ...d, boards, calendarNotes };
    });
  };

  const moveCard = (boardId, monthKey, fromCol, toCol, cardId) => {
    patchMonthBoard(boardId, monthKey, (mb) => {
      const columns = mb.columns.map((c) => (c.id === fromCol ? { ...c, cardIds: c.cardIds.filter((id) => id !== cardId) } : c));
      const finalColumns = columns.map((c) => (c.id === toCol && !c.cardIds.includes(cardId) ? { ...c, cardIds: [...c.cardIds, cardId] } : c));
      const toIndex = mb.columns.findIndex((c) => c.id === toCol);
      const card = mb.cards[cardId];
      // Menyeret kartu langsung ke "Sedang Dikerjakan" juga mengaktifkan timer,
      // sama seperti mencentangnya — kalau belum pernah dimulai sebelumnya.
      const cards = toIndex === 1 && card && !card.startedAt ? { ...mb.cards, [cardId]: { ...card, startedAt: Date.now() } } : mb.cards;
      return { ...mb, columns: finalColumns, cards };
    });
  };

  const updateCard = (boardId, monthKey, cardId, patch) => {
    patchMonthBoard(boardId, monthKey, (mb) => {
      if (!mb.cards[cardId]) return null;
      return { ...mb, cards: { ...mb.cards, [cardId]: { ...mb.cards[cardId], ...patch } } };
    });
  };

  const toggleCheck = (boardId, monthKey, colId, cardId) => {
    patchMonthBoard(boardId, monthKey, (mb) => {
      const colIndex = mb.columns.findIndex((c) => c.id === colId);
      const card = mb.cards[cardId];
      if (!card) return null;
      const newChecked = !card.checked;
      let cards = { ...mb.cards, [cardId]: { ...card, checked: newChecked } };
      let columns = mb.columns;

      if (newChecked && colIndex >= 0 && colIndex <= 1 && colIndex < mb.columns.length - 1) {
        const targetIndex = colIndex + 1;
        columns = mb.columns.map((c, i) => {
          if (c.id === colId) return { ...c, cardIds: c.cardIds.filter((id) => id !== cardId) };
          // Kartu yang baru dicentang selalu masuk ke urutan paling atas
          // kolom tujuan (Sedang Dikerjakan / Selesai) — kartu lama di
          // kolom itu otomatis turun, sama seperti kartu yang baru dibuat.
          if (i === targetIndex) return { ...c, cardIds: [cardId, ...c.cardIds] };
          return c;
        });
        const clearDuration = targetIndex === 2;
        const startingNow = targetIndex === 1 && !cards[cardId].startedAt;
        cards = {
          ...cards,
          [cardId]: {
            ...cards[cardId],
            checked: false,
            duration: clearDuration ? null : cards[cardId].duration,
            startedAt: startingNow ? Date.now() : cards[cardId].startedAt,
          },
        };
      }
      return { ...mb, columns, cards };
    });
  };

  // Menandai kartu sebagai prioritas tinggi. Saat dinyalakan, kartu langsung
  // dipindah ke urutan paling atas kolomnya (di-pin) — kartu lain otomatis
  // turun. Saat dimatikan, posisinya dibiarkan apa adanya.
  const togglePriority = (boardId, monthKey, colId, cardId) => {
    patchMonthBoard(boardId, monthKey, (mb) => {
      const card = mb.cards[cardId];
      if (!card) return null;
      const newPriority = !card.priority;
      const cards = { ...mb.cards, [cardId]: { ...card, priority: newPriority } };
      let columns = mb.columns;
      if (newPriority) {
        columns = mb.columns.map((c) => (c.id === colId ? { ...c, cardIds: [cardId, ...c.cardIds.filter((id) => id !== cardId)] } : c));
      }
      return { ...mb, columns, cards };
    });
  };


  // Menambahkan kartu dari kalender bekerja persis seperti menambah kartu
  // langsung dari papan (jenis, jumlah, tim terlibat, durasi, kolom tujuan) —
  // hanya saja tanggal & bulannya ditentukan oleh tanggal yang dipilih di
  // kalender, sehingga otomatis tersinkron ke papan yang sesuai.
  const addCalendarNote = (dateStr, boardId, colId, text, cardType, duration, involvedMembers, qty, rab) => {
    const board = wsData.boards[boardId];
    if (!board || (!text.trim() && !cardType)) return;
    const monthKey = monthKeyFromTimestamp(dateInputToTimestamp(dateStr));
    const monthBoard = getMonthBoard(board, monthKey);
    const targetCol = monthBoard.columns.find((c) => c.id === colId) || monthBoard.columns[0];
    if (!targetCol) return;
    const finalMembers = involvedMembers && involvedMembers.length ? involvedMembers : currentUser ? [currentUser.username] : [];
    const cardId = addCard(boardId, monthKey, targetCol.id, text, duration || null, finalMembers, cardType || "", qty, dateInputToTimestamp(dateStr), rab, true);
    const noteId = uid();
    setWsData((d) => {
      const list = d.calendarNotes[dateStr] || [];
      return { ...d, calendarNotes: { ...d.calendarNotes, [dateStr]: [...list, { id: noteId, boardId, monthKey, cardId }] } };
    });
  };

  const deleteCalendarNote = (dateStr, note) => {
    deleteCard(note.boardId, note.monthKey, note.cardId);
    setWsData((d) => {
      const list = (d.calendarNotes[dateStr] || []).filter((n) => n.id !== note.id);
      const calendarNotes = { ...d.calendarNotes };
      if (list.length) calendarNotes[dateStr] = list;
      else delete calendarNotes[dateStr];
      return { ...d, calendarNotes };
    });
  };

  const toggleCalendarNote = (note) => {
    const board = wsData.boards[note.boardId];
    if (!board) return;
    const loc = findCardLocation(board, note.monthKey, note.cardId);
    if (!loc) return;
    toggleCheck(note.boardId, note.monthKey, loc.colId, note.cardId);
  };

  // ---- Note actions ----
  const addNote = () => {
    const id = uid();
    setWsData((d) => ({
      ...d,
      notes: { ...d.notes, [id]: { id, title: "Catatan Baru", content: "", updatedAt: Date.now() } },
      noteOrder: [...d.noteOrder, id],
      active: { type: "note", id },
    }));
  };

  const updateNote = (id, patch) => {
    setWsData((d) => ({ ...d, notes: { ...d.notes, [id]: { ...d.notes[id], ...patch, updatedAt: Date.now() } } }));
  };

  const deleteNote = (id) => {
    setWsData((d) => {
      const notes = { ...d.notes };
      delete notes[id];
      const noteOrder = d.noteOrder.filter((n) => n !== id);
      const active =
        d.active.type === "note" && d.active.id === id
          ? noteOrder.length
            ? { type: "note", id: noteOrder[0] }
            : { type: "none" }
          : d.active;
      return { ...d, notes, noteOrder, active };
    });
  };

  // ---- Moodboard actions ----
  const addMoodboard = () => {
    const id = uid();
    setWsData((d) => ({
      ...d,
      moodboards: { ...d.moodboards, [id]: { id, title: "Moodboard Baru", items: {}, itemOrder: [] } },
      moodboardOrder: [...d.moodboardOrder, id],
      active: { type: "moodboard", id },
    }));
  };

  const deleteMoodboard = (id) => {
    setWsData((d) => {
      const moodboards = { ...d.moodboards };
      delete moodboards[id];
      const moodboardOrder = d.moodboardOrder.filter((m) => m !== id);
      const active =
        d.active.type === "moodboard" && d.active.id === id
          ? moodboardOrder.length
            ? { type: "moodboard", id: moodboardOrder[0] }
            : { type: "none" }
          : d.active;
      return { ...d, moodboards, moodboardOrder, active };
    });
  };

  const updateMoodboardTitle = (id, title) => {
    setWsData((d) => ({ ...d, moodboards: { ...d.moodboards, [id]: { ...d.moodboards[id], title } } }));
  };

  const addMoodboardItem = (boardId) => {
    setWsData((d) => {
      const board = d.moodboards[boardId];
      if (!board) return d;
      const id = uid();
      const idx = board.itemOrder.length;
      const item = { id, text: "", x: 24 + (idx % 5) * 36, y: 24 + (idx % 5) * 36, color: MOOD_COLORS[idx % MOOD_COLORS.length] };
      return { ...d, moodboards: { ...d.moodboards, [boardId]: { ...board, items: { ...board.items, [id]: item }, itemOrder: [...board.itemOrder, id] } } };
    });
  };

  const updateMoodboardItem = (boardId, itemId, patch) => {
    setWsData((d) => {
      const board = d.moodboards[boardId];
      if (!board || !board.items[itemId]) return d;
      return { ...d, moodboards: { ...d.moodboards, [boardId]: { ...board, items: { ...board.items, [itemId]: { ...board.items[itemId], ...patch } } } } };
    });
  };

  const deleteMoodboardItem = (boardId, itemId) => {
    setWsData((d) => {
      const board = d.moodboards[boardId];
      if (!board) return d;
      const items = { ...board.items };
      delete items[itemId];
      const itemOrder = board.itemOrder.filter((i) => i !== itemId);
      return { ...d, moodboards: { ...d.moodboards, [boardId]: { ...board, items, itemOrder } } };
    });
  };

  const bringMoodboardItemFront = (boardId, itemId) => {
    setWsData((d) => {
      const board = d.moodboards[boardId];
      if (!board || board.itemOrder[board.itemOrder.length - 1] === itemId) return d;
      const itemOrder = [...board.itemOrder.filter((i) => i !== itemId), itemId];
      return { ...d, moodboards: { ...d.moodboards, [boardId]: { ...board, itemOrder } } };
    });
  };

  // ---- Mind map actions ----
  const addMindmap = () => {
    const id = uid();
    const rootId = uid();
    setWsData((d) => ({
      ...d,
      mindmaps: {
        ...d.mindmaps,
        [id]: {
          id,
          title: "Mind Map Baru",
          rootId,
          nodes: { [rootId]: { id: rootId, text: "Topik Utama", x: 640, y: 380, color: MINDMAP_PALETTE[0], parentId: null } },
        },
      },
      mindmapOrder: [...d.mindmapOrder, id],
      active: { type: "mindmap", id },
    }));
  };

  const deleteMindmap = (id) => {
    setWsData((d) => {
      const mindmaps = { ...d.mindmaps };
      delete mindmaps[id];
      const mindmapOrder = d.mindmapOrder.filter((m) => m !== id);
      const active =
        d.active.type === "mindmap" && d.active.id === id
          ? mindmapOrder.length
            ? { type: "mindmap", id: mindmapOrder[0] }
            : { type: "none" }
          : d.active;
      return { ...d, mindmaps, mindmapOrder, active };
    });
  };

  const updateMindmapTitle = (id, title) => {
    setWsData((d) => ({ ...d, mindmaps: { ...d.mindmaps, [id]: { ...d.mindmaps[id], title } } }));
  };

  const addMindmapNode = (mapId, parentId) => {
    setWsData((d) => {
      const map = d.mindmaps[mapId];
      const parent = map?.nodes[parentId];
      if (!map || !parent) return d;
      const siblings = Object.values(map.nodes).filter((n) => n.parentId === parentId);
      const color = parentId === map.rootId ? MINDMAP_PALETTE[siblings.length % MINDMAP_PALETTE.length] : parent.color;
      const dy = (siblings.length % 2 === 0 ? 1 : -1) * Math.ceil((siblings.length + 1) / 2) * 90;
      const id = uid();
      const newNode = { id, text: "Cabang Baru", x: parent.x + 220, y: parent.y + dy, color, parentId };
      return { ...d, mindmaps: { ...d.mindmaps, [mapId]: { ...map, nodes: { ...map.nodes, [id]: newNode } } } };
    });
  };

  const updateMindmapNode = (mapId, nodeId, patch) => {
    setWsData((d) => {
      const map = d.mindmaps[mapId];
      if (!map || !map.nodes[nodeId]) return d;
      return { ...d, mindmaps: { ...d.mindmaps, [mapId]: { ...map, nodes: { ...map.nodes, [nodeId]: { ...map.nodes[nodeId], ...patch } } } } };
    });
  };

  const deleteMindmapNode = (mapId, nodeId) => {
    setWsData((d) => {
      const map = d.mindmaps[mapId];
      if (!map || nodeId === map.rootId) return d;
      const toDelete = new Set([nodeId]);
      let changed = true;
      while (changed) {
        changed = false;
        Object.values(map.nodes).forEach((n) => {
          if (n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
            toDelete.add(n.id);
            changed = true;
          }
        });
      }
      const nodes = { ...map.nodes };
      toDelete.forEach((nid) => delete nodes[nid]);
      return { ...d, mindmaps: { ...d.mindmaps, [mapId]: { ...map, nodes } } };
    });
  };

  const goToUrgentCard = (item) => {
    setActiveWsId((cur) => cur); // no-op, already in this workspace
    setActive({ type: "board", id: item.boardId });
    setShowNotifPanel(false);
    closeSidebar();
  };

  return (
    <div ref={appRef} className={`rw-app ${isFullscreen ? "fullscreen-mode" : ""}`} data-theme={theme} style={styles.app}>
      <style>{RESPONSIVE_CSS}</style>

      <div className="rw-topbar" style={styles.topbar}>
        <button style={styles.hamburgerBtn} onClick={() => setSidebarOpen(true)} aria-label="Buka menu">
          ☰
        </button>
        <span style={styles.topbarTitle}>{currentTitle}</span>
      </div>
      <div className={`rw-backdrop ${sidebarOpen ? "open" : ""}`} onClick={closeSidebar} />

      <Sidebar
        sidebarOpen={sidebarOpen}
        onClose={closeSidebar}
        collapsed={sidebarCollapsed && isDesktopViewport}
        onToggleCollapsed={toggleSidebarCollapsed}
        currentUser={currentUser}
        onLogout={handleLogout}
        theme={theme}
        onToggleTheme={toggleTheme}
        canInstall={canShowInstallButton}
        onInstallClick={handleInstallClick}
        isAdmin={isAdmin}
        accounts={accounts}
        showAccountPanel={showAccountPanel}
        setShowAccountPanel={setShowAccountPanel}
        newAccUsername={newAccUsername}
        setNewAccUsername={setNewAccUsername}
        newAccPassword={newAccPassword}
        setNewAccPassword={setNewAccPassword}
        newAccRole={newAccRole}
        setNewAccRole={setNewAccRole}
        editAccRole={editAccRole}
        setEditAccRole={setEditAccRole}
        inboxOpen={inboxOpen}
        inboxCount={inboxCount}
        onSelectInbox={() => {
          setInboxOpen(true);
          closeSidebar();
        }}
        accountError={accountError}
        onAddAccount={handleAddAccount}
        onRequestDeleteAccount={(u) => requestConfirm(`Hapus akun "${u}"?`, () => performDeleteAccount(u))}
        editingAccount={editingAccount}
        editAccUsername={editAccUsername}
        setEditAccUsername={setEditAccUsername}
        editAccPassword={editAccPassword}
        setEditAccPassword={setEditAccPassword}
        editAccError={editAccError}
        onStartEditAccount={startEditAccount}
        onCancelEditAccount={cancelEditAccount}
        onSaveEditAccount={handleSaveEditAccount}
        workspaces={workspaces}
        activeWsId={activeWsId}
        onSelectWs={(id) => {
          setInboxOpen(false);
          setActiveWsId(id);
          closeSidebar();
        }}
        onDeleteWs={requestDeleteWorkspace}
        onExportWs={exportWorkspaceById}
        onRequestConfirm={requestConfirm}
        showAddWs={showAddWs}
        setShowAddWs={setShowAddWs}
        newWsName={newWsName}
        setNewWsName={setNewWsName}
        newWsMode={newWsMode}
        setNewWsMode={setNewWsMode}
        newWsRoster={newWsRoster}
        setNewWsRoster={setNewWsRoster}
        allUsernames={allUsernames}
        rosterPanelWsId={rosterPanelWsId}
        onToggleRosterPanel={(id) => setRosterPanelWsId((cur) => (cur === id ? null : id))}
        onUpdateRoster={updateWorkspaceRoster}
        onCreateWs={createWorkspace}
        wsData={wsData}
        onSelectBoard={(id) => {
          setActive({ type: "board", id });
          closeSidebar();
        }}
        onSelectNote={(id) => {
          setActive({ type: "note", id });
          closeSidebar();
        }}
        onSelectInsight={() => {
          setActive({ type: "insight" });
          closeSidebar();
        }}
        onSelectCalendar={() => {
          setActive({ type: "calendar" });
          closeSidebar();
        }}
        onSelectMoodboard={(id) => {
          setActive({ type: "moodboard", id });
          closeSidebar();
        }}
        onSelectMindmap={(id) => {
          setActive({ type: "mindmap", id });
          closeSidebar();
        }}
        onAddBoard={() => {
          setInboxOpen(false);
          addBoard();
        }}
        onAddNote={() => {
          setInboxOpen(false);
          addNote();
        }}
        onAddMoodboard={() => {
          setInboxOpen(false);
          addMoodboard();
        }}
        onAddMindmap={() => {
          setInboxOpen(false);
          addMindmap();
        }}
        onDeleteBoard={deleteBoard}
        onDeleteNote={deleteNote}
        onDeleteMoodboard={deleteMoodboard}
        onDeleteMindmap={deleteMindmap}
        urgentCount={urgentCount}
        overdue={overdue}
        dueSoon={dueSoon}
        showNotifPanel={showNotifPanel}
        onToggleNotifPanel={() => setShowNotifPanel((v) => !v)}
        onGoToUrgentCard={goToUrgentCard}
      />
      <button
        style={styles.fullscreenBtn}
        onClick={toggleFullscreen}
        title={isFullscreen ? "Keluar layar penuh" : "Layar penuh"}
        aria-label={isFullscreen ? "Keluar layar penuh" : "Layar penuh"}
      >
        {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>
      <main className="rw-main" style={styles.main}>
        {inboxOpen && (
          <RequestsInbox
            requests={requests}
            intakeConfig={displayIntake}
            isAdmin={isAdmin}
            currentUsername={currentUser.username}
            wsData={wsData}
            localIsIntake={localIsIntake}
            refreshing={requestsRefreshing}
            onRefresh={refreshRequests}
            onToggleAccept={acceptFromInbox}
            onOpenIntakeWs={openIntakeWorkspace}
          />
        )}
        {!inboxOpen && activeWs?.mode === "team" && (
          <div style={styles.teamBanner}>Ruang tim — hanya anggota yang disetujui admin yang bisa membuka dan mengedit ruang ini.</div>
        )}
        {!inboxOpen && activeBoard && (
          <BoardView
            board={activeBoard}
            members={availableMembers}
            cardTypes={wsData.cardTypes}
            onAddCardType={addCardType}
            onRenameCardType={renameCardType}
            onDeleteCardType={deleteCardType}
            isAdmin={isAdmin}
            currentUsername={currentUser.username}
            onRename={renameBoard}
            onAddCard={addCard}
            onDeleteCard={deleteCard}
            onMoveCard={moveCard}
            onUpdateCard={updateCard}
            onToggleCheck={toggleCheck}
            onTogglePriority={togglePriority}
            onRequestConfirm={requestConfirm}
            dragCard={dragCard}
            setDragCard={setDragCard}
            intakeBoardId={intakeBoardIdHere}
            canSetIntake={isAdmin && activeWs?.mode === "team"}
            onSetIntake={setIntakeBoard}
            onToggleAccept={toggleAccept}
          />
        )}
        {!inboxOpen && activeNote && <NoteView note={activeNote} onUpdate={updateNote} />}
        {!inboxOpen && activeInsight && <InsightView wsData={wsData} />}
        {!inboxOpen && activeCalendar && (
          <CalendarView
            wsData={wsData}
            currentUsername={currentUser.username}
            members={availableMembers}
            isAdmin={isAdmin}
            cardTypes={wsData.cardTypes}
            onAddCardType={addCardType}
            onRenameCardType={renameCardType}
            onDeleteCardType={deleteCardType}
            onAddNote={addCalendarNote}
            onDeleteNote={deleteCalendarNote}
            onToggleNote={toggleCalendarNote}
            onRequestConfirm={requestConfirm}
          />
        )}
        {!inboxOpen && activeMoodboard && (
          <MoodboardView
            board={activeMoodboard}
            onUpdateTitle={(title) => updateMoodboardTitle(activeMoodboard.id, title)}
            onAddItem={() => addMoodboardItem(activeMoodboard.id)}
            onUpdateItem={(itemId, patch) => updateMoodboardItem(activeMoodboard.id, itemId, patch)}
            onDeleteItem={(itemId) => requestConfirm("Hapus kartu ini?", () => deleteMoodboardItem(activeMoodboard.id, itemId))}
            onBringFront={(itemId) => bringMoodboardItemFront(activeMoodboard.id, itemId)}
          />
        )}
        {!inboxOpen && activeMindmap && (
          <MindMapView
            map={activeMindmap}
            onUpdateTitle={(title) => updateMindmapTitle(activeMindmap.id, title)}
            onAddNode={(parentId) => addMindmapNode(activeMindmap.id, parentId)}
            onUpdateNode={(nodeId, patch) => updateMindmapNode(activeMindmap.id, nodeId, patch)}
            onDeleteNode={(nodeId) => requestConfirm("Hapus cabang ini beserta semua turunannya?", () => deleteMindmapNode(activeMindmap.id, nodeId))}
          />
        )}
        {!inboxOpen && !activeBoard && !activeNote && !activeInsight && !activeCalendar && !activeMoodboard && !activeMindmap && (
          <div style={styles.empty}>
            <div style={styles.emptyTitle}>Belum ada yang dipilih</div>
            <div style={styles.emptyText}>Buat papan untuk melacak pekerjaan, catatan untuk menulis ide, moodboard untuk kumpulkan inspirasi, atau mind map untuk memetakan gagasan.</div>
          </div>
        )}
      </main>

      {confirmDialog && (
        <div style={styles.modalBackdrop} onClick={() => setConfirmDialog(null)}>
          <div style={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalMessage}>{confirmDialog.message}</div>
            <div style={styles.modalActions}>
              <button
                style={styles.modalCancel}
                onClick={() => {
                  confirmDialog.onCancel?.();
                  setConfirmDialog(null);
                }}
              >
                Batal
              </button>
              <button
                style={styles.modalConfirm}
                onClick={() => {
                  confirmDialog.onConfirm();
                  setConfirmDialog(null);
                }}
              >
                {confirmDialog.confirmLabel || "Hapus"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showIosInstallHint && (
        <div style={styles.modalBackdrop} onClick={() => setShowIosInstallHint(false)}>
          <div style={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalMessage}>
              Untuk memasang aplikasi ini di iPhone/iPad:
              <br />
              1. Ketuk ikon <strong>Share</strong> (kotak dengan panah ke atas) di bar Safari.
              <br />
              2. Pilih <strong>&quot;Add to Home Screen&quot;</strong> / &quot;Tambah ke Layar Utama&quot;.
              <br />
              3. Ketuk <strong>Tambah</strong>, dan ikon aplikasi akan muncul di layar utama HP.
            </div>
            <div style={styles.modalActions}>
              <button style={styles.modalOk} onClick={() => setShowIosInstallHint(false)}>
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AuthScreen({ mode, username, password, error, submitting, setUsername, setPassword, onSubmit }) {
  return (
    <div style={styles.authWrap}>
      <style>{RESPONSIVE_CSS}</style>
      <div style={styles.authCard}>
        <div style={styles.authBrand}>
          <LogoMark size={30} />
          <span style={styles.authBrandName}>Kanban YISS</span>
        </div>
        <div style={styles.authSubtitle}>Portal Kerja Tim</div>

        {mode === "setup" && (
          <div style={styles.authHint}>
            Belum ada akun. Buat akun admin pertama untuk mengelola portal ini.
          </div>
        )}

        <input style={styles.authInput} placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSubmit()} autoFocus />
        <input style={styles.authInput} type="password" placeholder="Kata sandi" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSubmit()} />
        {error && <div style={styles.authError}>{error}</div>}
        <button style={styles.authSubmitBtn} onClick={onSubmit} disabled={submitting}>
          {submitting ? "Memproses…" : mode === "setup" ? "Buat Akun Admin" : "Masuk"}
        </button>
      </div>
    </div>
  );
}

function Sidebar({
  sidebarOpen,
  onClose,
  collapsed,
  onToggleCollapsed,
  currentUser,
  onLogout,
  theme,
  onToggleTheme,
  canInstall,
  onInstallClick,
  isAdmin,
  accounts,
  showAccountPanel,
  setShowAccountPanel,
  newAccUsername,
  setNewAccUsername,
  newAccPassword,
  setNewAccPassword,
  newAccRole,
  setNewAccRole,
  accountError,
  onAddAccount,
  onRequestDeleteAccount,
  editingAccount,
  editAccUsername,
  setEditAccUsername,
  editAccPassword,
  setEditAccPassword,
  editAccError,
  onStartEditAccount,
  onCancelEditAccount,
  onSaveEditAccount,
  workspaces,
  activeWsId,
  onSelectWs,
  onDeleteWs,
  onExportWs,
  onRequestConfirm,
  showAddWs,
  setShowAddWs,
  newWsName,
  setNewWsName,
  newWsMode,
  setNewWsMode,
  newWsRoster,
  setNewWsRoster,
  allUsernames,
  rosterPanelWsId,
  onToggleRosterPanel,
  onUpdateRoster,
  onCreateWs,
  wsData,
  onSelectBoard,
  onSelectNote,
  onSelectInsight,
  onSelectCalendar,
  onSelectMoodboard,
  onSelectMindmap,
  onAddBoard,
  onAddNote,
  onAddMoodboard,
  onAddMindmap,
  onDeleteBoard,
  onDeleteNote,
  onDeleteMoodboard,
  onDeleteMindmap,
  urgentCount,
  overdue,
  dueSoon,
  showNotifPanel,
  onToggleNotifPanel,
  onGoToUrgentCard,
  editAccRole,
  setEditAccRole,
  inboxOpen,
  inboxCount,
  onSelectInbox,
}) {
  const notifPanel = showNotifPanel && (
    <>
      <div style={styles.notifBackdrop} onClick={onToggleNotifPanel} />
      <div style={{ ...styles.notifPanel, left: collapsed ? 74 : 14 }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.calendarDialogHeadRow}>
          <div style={styles.notifTitle}>Notifikasi Tenggat</div>
          <button style={styles.cardDelete} onClick={onToggleNotifPanel} title="Tutup" aria-label="Tutup notifikasi">
            <X size={15} />
          </button>
        </div>
        {urgentCount === 0 && <div style={styles.notifEmpty}>Tidak ada kartu yang mendekati atau melewati tenggat.</div>}
        {overdue.length > 0 && (
          <div style={styles.notifGroup}>
            <div style={styles.notifGroupLabelOverdue}>Terlambat</div>
            {overdue.map((it, i) => (
              <div key={i} style={styles.notifItem} onClick={() => onGoToUrgentCard(it)}>
                <div style={styles.notifItemText}>{it.cardText}</div>
                <div style={styles.notifItemMeta}>{it.boardName} · {it.columnName} · {it.text}</div>
              </div>
            ))}
          </div>
        )}
        {dueSoon.length > 0 && (
          <div style={styles.notifGroup}>
            <div style={styles.notifGroupLabelSoon}>Mendekati tenggat (&lt; 12 jam)</div>
            {dueSoon.map((it, i) => (
              <div key={i} style={styles.notifItem} onClick={() => onGoToUrgentCard(it)}>
                <div style={styles.notifItemText}>{it.cardText}</div>
                <div style={styles.notifItemMeta}>{it.boardName} · {it.columnName} · {it.text}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );

  if (collapsed) {
    return (
      <aside className={`rw-sidebar collapsed ${sidebarOpen ? "open" : ""}`} style={{ ...styles.sidebar, ...styles.sidebarCollapsed }}>
        <div style={styles.collapsedTop}>
          <LogoMark size={22} />
          <button className="rw-collapse-btn" style={styles.collapseToggleBtn} onClick={onToggleCollapsed} title="Perluas sidebar" aria-label="Perluas sidebar">
            <ChevronRight size={15} />
          </button>
        </div>

        <div style={styles.collapsedRail}>
          <button className="rw-collapsed-icon" style={styles.collapsedIconBtn} onClick={onToggleCollapsed} title="Ruang Kerja (perluas untuk memilih)">
            <Users size={17} />
          </button>
          <button className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, position: "relative" }} onClick={onToggleNotifPanel} title="Notifikasi tenggat waktu" aria-label="Notifikasi">
            <Bell size={16} />
            {urgentCount > 0 && !showNotifPanel && <span style={styles.bellBadge}>{urgentCount}</span>}
          </button>
          <button className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, position: "relative", ...(inboxOpen ? styles.collapsedIconBtnActive : {}) }} onClick={onSelectInbox} title="Pengajuan Masuk">
            <Inbox size={17} />
            {inboxCount > 0 && <span style={styles.bellBadge}>{inboxCount}</span>}
          </button>
          <button className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "insight" ? styles.collapsedIconBtnActive : {}) }} onClick={onSelectInsight} title="Insight">
            <PieChart size={17} />
          </button>
          <button className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "calendar" ? styles.collapsedIconBtnActive : {}) }} onClick={onSelectCalendar} title="Kalender">
            <Calendar size={17} />
          </button>
          <div style={styles.collapsedDivider} />
          <button
            className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "board" ? styles.collapsedIconBtnActive : {}) }}
            onClick={() => (wsData.boardOrder.length ? onSelectBoard(wsData.active.type === "board" ? wsData.active.id : wsData.boardOrder[0]) : onToggleCollapsed())}
            title="Papan"
          >
            <LayoutGrid size={17} />
          </button>
          <button
            className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "note" ? styles.collapsedIconBtnActive : {}) }}
            onClick={() => (wsData.noteOrder.length ? onSelectNote(wsData.active.type === "note" ? wsData.active.id : wsData.noteOrder[0]) : onToggleCollapsed())}
            title="Catatan"
          >
            <FileText size={17} />
          </button>
          <button
            className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "moodboard" ? styles.collapsedIconBtnActive : {}) }}
            onClick={() => (wsData.moodboardOrder.length ? onSelectMoodboard(wsData.active.type === "moodboard" ? wsData.active.id : wsData.moodboardOrder[0]) : onToggleCollapsed())}
            title="Moodboard"
          >
            <Palette size={17} />
          </button>
          <button
            className="rw-collapsed-icon" style={{ ...styles.collapsedIconBtn, ...(wsData.active.type === "mindmap" ? styles.collapsedIconBtnActive : {}) }}
            onClick={() => (wsData.mindmapOrder.length ? onSelectMindmap(wsData.active.type === "mindmap" ? wsData.active.id : wsData.mindmapOrder[0]) : onToggleCollapsed())}
            title="Mind Map"
          >
            <GitBranch size={17} />
          </button>
          {isAdmin && (
            <>
              <div style={styles.collapsedDivider} />
              <button className="rw-collapsed-icon" style={styles.collapsedIconBtn} onClick={onToggleCollapsed} title="Kelola Akun (perluas untuk mengelola)">
                <ShieldCheck size={17} />
              </button>
            </>
          )}
        </div>

        <div style={styles.collapsedBottom}>
          {canInstall && (
            <button style={styles.logoutBtn} onClick={onInstallClick} title="Pasang aplikasi ke HP">
              <Smartphone size={15} />
            </button>
          )}
          <button style={styles.logoutBtn} onClick={onToggleTheme} title={theme === "light" ? "Mode gelap" : "Mode terang"}>
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <button style={styles.logoutBtn} onClick={onLogout} title="Keluar">
            <LogOut size={15} />
          </button>
        </div>
        {notifPanel}
      </aside>
    );
  }

  return (
    <aside className={`rw-sidebar ${sidebarOpen ? "open" : ""}`} style={styles.sidebar}>
      <div style={styles.brandRow}>
        <div style={styles.brand}>
          <LogoMark size={22} />
          <span style={styles.brandName}>Kanban YISS</span>
        </div>
        <button className="rw-collapse-btn" style={styles.collapseToggleBtn} onClick={onToggleCollapsed} title="Ciutkan sidebar" aria-label="Ciutkan sidebar">
          <ChevronLeft size={15} />
        </button>
        <button style={styles.sidebarCloseBtn} onClick={onClose} aria-label="Tutup menu">
          <X size={20} />
        </button>
      </div>

      <div style={styles.userRow}>
        <div style={styles.userInfo}>
          <span style={styles.userName}>{currentUser.username}</span>
          <span style={{ ...styles.userRoleBadge, ...(isAdmin ? styles.userRoleBadgeAdmin : {}) }}>{isAdmin ? ROLE_LABEL.admin : ROLE_LABEL[currentUser.role] || ROLE_LABEL.operator}</span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {canInstall && (
            <button style={styles.logoutBtn} onClick={onInstallClick} title="Pasang aplikasi ke HP">
              <Smartphone size={15} />
            </button>
          )}
          <button style={styles.bellBtn} onClick={onToggleNotifPanel} title="Notifikasi tenggat waktu" aria-label="Notifikasi">
            <Bell size={15} />
            {urgentCount > 0 && !showNotifPanel && <span style={styles.bellBadge}>{urgentCount}</span>}
          </button>
          <button style={styles.logoutBtn} onClick={onToggleTheme} title={theme === "light" ? "Mode gelap" : "Mode terang"}>
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <button style={styles.logoutBtn} onClick={onLogout} title="Keluar">
            <LogOut size={15} />
          </button>
        </div>
      </div>
      {notifPanel}

      {isAdmin && (
        <div style={styles.wsGroup}>
          <div style={styles.wsHead}>
            <span style={styles.wsHeadLabel}>
              <ShieldCheck size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
              Kelola Akun
            </span>
            <button style={styles.tabAdd} onClick={() => setShowAccountPanel((v) => !v)} title="Kelola akun portal">
              <Plus size={13} />
            </button>
          </div>
          {showAccountPanel && (
            <div style={styles.addWsPanel}>
              <div style={styles.memberList}>
                {["admin", "operator", "submitter"].map((groupRole) => {
                  const group = (accounts || [])
                    .filter((a) => (a.role || "operator") === groupRole)
                    .sort((x, y) => x.username.localeCompare(y.username, "id", { sensitivity: "base" }));
                  return (
                    <div key={groupRole} style={styles.accountGroup}>
                      <div style={styles.accountGroupHead}>
                        <span>{ROLE_LABEL[groupRole]}</span>
                        <span style={styles.accountGroupCount}>{group.length}</span>
                      </div>
                      {group.length === 0 ? (
                        <div style={styles.accountGroupEmpty}>Belum ada akun</div>
                      ) : (
                        group.map((a) =>
                  editingAccount === a.username ? (
                    <div key={a.username} style={styles.editAccountRow}>
                      <input
                        style={styles.addWsInput}
                        placeholder="Username…"
                        value={editAccUsername}
                        onChange={(e) => setEditAccUsername(e.target.value)}
                        autoFocus
                      />
                      <input
                        style={styles.addWsInput}
                        type="password"
                        placeholder="Kata sandi baru (kosongkan jika tidak diubah)"
                        value={editAccPassword}
                        onChange={(e) => setEditAccPassword(e.target.value)}
                      />
                      {a.username === currentUser.username ? (
                        <div style={styles.modeHint}>Jenis akunmu ({ROLE_LABEL[a.role] || ROLE_LABEL.operator}) tidak bisa diubah sendiri.</div>
                      ) : (
                        <div style={styles.modeToggle}>
                          {["operator", "admin", "submitter"].map((r) => (
                            <button key={r} style={{ ...styles.modeBtn, ...(editAccRole === r ? styles.modeBtnActive : {}) }} onClick={() => setEditAccRole(r)}>
                              {ROLE_LABEL[r]}
                            </button>
                          ))}
                        </div>
                      )}
                      {editAccError && <div style={styles.authError}>{editAccError}</div>}
                      <div style={{ display: "flex", gap: 6 }}>
                        <button style={{ ...styles.createWsBtn, flex: 1 }} onClick={onSaveEditAccount}>
                          Simpan
                        </button>
                        <button style={styles.addTypeCancelBtn} onClick={onCancelEditAccount} title="Batal">
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div key={a.username} style={styles.memberRow}>
                      <span>
                        {a.username}
                      </span>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button style={styles.memberDelete} onClick={() => onStartEditAccount(a.username)} title="Edit akun">
                          <Pencil size={13} />
                        </button>
                        <button style={styles.memberDelete} onClick={() => onRequestDeleteAccount(a.username)} title="Hapus akun">
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  )
                        )
                      )}
                    </div>
                  );
                })}
              </div>
              <input style={styles.addWsInput} placeholder="Username baru…" value={newAccUsername} onChange={(e) => setNewAccUsername(e.target.value)} />
              <input style={styles.addWsInput} type="password" placeholder="Kata sandi…" value={newAccPassword} onChange={(e) => setNewAccPassword(e.target.value)} />
              <div style={styles.modeToggle}>
                {["operator", "admin", "submitter"].map((r) => (
                  <button key={r} style={{ ...styles.modeBtn, ...(newAccRole === r ? styles.modeBtnActive : {}) }} onClick={() => setNewAccRole(r)}>
                    {ROLE_LABEL[r]}
                  </button>
                ))}
              </div>
              <div style={styles.modeHint}>
                {newAccRole === "submitter"
                  ? "Submitter: orang di luar tim media. Hanya bisa mengajukan pekerjaan dan memantau progresnya."
                  : newAccRole === "admin"
                  ? "Admin: mengelola akun, ruang tim, dan papan penerima pengajuan."
                  : "Operator: anggota tim media. Bisa menerima pengajuan dan mengerjakan kartu."}
              </div>
              {accountError && <div style={styles.authError}>{accountError}</div>}
              <button style={styles.createWsBtn} onClick={onAddAccount}>
                Tambah Akun
              </button>
            </div>
          )}
        </div>
      )}

      <div style={styles.divider} />

      <div style={styles.wsGroup}>
        <div style={styles.wsHead}>
          <span style={styles.wsHeadLabel}>Ruang Kerja</span>
          <button style={styles.tabAdd} onClick={() => setShowAddWs((v) => !v)} title="Tambah ruang">
            <Plus size={13} />
          </button>
        </div>
        <div style={styles.list}>
          {workspaces.map((ws) => (
            <div key={ws.id} style={{ ...styles.wsItem, ...(ws.id === activeWsId ? styles.wsItemActive : {}) }} onClick={() => onSelectWs(ws.id)}>
              <span style={styles.listItemText}>{ws.name}</span>
              <span style={{ ...styles.wsBadge, ...(ws.mode === "team" ? styles.wsBadgeTeam : {}) }}>{ws.mode === "team" ? "Tim" : "Pribadi"}</span>
              {ws.mode === "team" && isAdmin && (
                <button
                  style={styles.iconBtnSmall}
                  title="Kelola anggota ruang tim"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRosterPanel(ws.id);
                  }}
                >
                  <ShieldCheck size={13} />
                </button>
              )}
              <button
                style={styles.iconBtnSmall}
                title="Ekspor ke spreadsheet"
                onClick={(e) => {
                  e.stopPropagation();
                  onExportWs(ws);
                }}
              >
                <Download size={13} />
              </button>
              <button
                style={styles.listItemDelete}
                title="Hapus ruang"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteWs(ws);
                }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>

        {rosterPanelWsId &&
          (() => {
            const ws = workspaces.find((w) => w.id === rosterPanelWsId);
            if (!ws) return null;
            const roster = ws.allowedMembers || [];
            return (
              <div style={styles.addWsPanel}>
                <div style={styles.wsHeadLabel}>Anggota "{ws.name}"</div>
                <div style={styles.modeHint}>Hanya username yang dicentang yang bisa membuka & mengedit ruang tim ini.</div>
                <div style={styles.chipRow}>
                  {allUsernames.map((u) => {
                    const active = roster.includes(u);
                    return (
                      <button
                        key={u}
                        style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }}
                        onClick={() => onUpdateRoster(ws, active ? roster.filter((m) => m !== u) : [...roster, u])}
                      >
                        {u}
                      </button>
                    );
                  })}
                </div>
                <button style={styles.createWsBtn} onClick={() => onToggleRosterPanel(null)}>
                  Selesai
                </button>
              </div>
            );
          })()}

        {showAddWs && (
          <div style={styles.addWsPanel}>
            <input
              style={styles.addWsInput}
              placeholder="Nama ruang…"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onCreateWs()}
              autoFocus
            />
            <div style={styles.modeToggle}>
              <button style={{ ...styles.modeBtn, ...(newWsMode === "personal" ? styles.modeBtnActive : {}) }} onClick={() => setNewWsMode("personal")}>
                Pribadi
              </button>
              {isAdmin && (
                <button style={{ ...styles.modeBtn, ...(newWsMode === "team" ? styles.modeBtnActive : {}) }} onClick={() => setNewWsMode("team")}>
                  Tim
                </button>
              )}
            </div>
            {newWsMode === "team" && (
              <>
                <div style={styles.modeHint}>Pilih username yang boleh membuka & mengedit ruang tim ini (bisa diubah lagi nanti).</div>
                <div style={styles.chipRow}>
                  {allUsernames.map((u) => {
                    const active = newWsRoster.includes(u) || u === currentUser.username;
                    return (
                      <button
                        key={u}
                        disabled={u === currentUser.username}
                        style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }}
                        onClick={() => setNewWsRoster((r) => (r.includes(u) ? r.filter((m) => m !== u) : [...r, u]))}
                      >
                        {u}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <button style={styles.createWsBtn} onClick={onCreateWs}>
              Buat Ruang
            </button>
          </div>
        )}
      </div>

      <div style={styles.divider} />

      <div style={{ ...styles.insightNavItem, ...(inboxOpen ? styles.insightNavItemActive : {}) }} onClick={onSelectInbox}>
        <Inbox size={15} />
        <span style={{ flex: 1 }}>Pengajuan Masuk</span>
        {inboxCount > 0 && <span style={styles.navBadge}>{inboxCount}</span>}
      </div>

      <div
        style={{ ...styles.insightNavItem, ...(wsData.active.type === "insight" ? styles.insightNavItemActive : {}) }}
        onClick={onSelectInsight}
      >
        <PieChart size={15} />
        <span>Insight</span>
      </div>

      <div
        style={{ ...styles.insightNavItem, ...(wsData.active.type === "calendar" ? styles.insightNavItemActive : {}) }}
        onClick={onSelectCalendar}
      >
        <Calendar size={15} />
        <span>Kalender</span>
      </div>

      <div style={styles.divider} />

      <div style={styles.tabGroup}>
        <div style={{ ...styles.tab, ...styles.tabGold }}>
          <span>Papan</span>
          <button style={styles.tabAdd} onClick={onAddBoard} title="Tambah papan">
            <Plus size={13} />
          </button>
        </div>
        <div style={styles.list}>
          {wsData.boardOrder.map((id) => {
            const b = wsData.boards[id];
            const isActive = wsData.active.type === "board" && wsData.active.id === id;
            return (
              <div key={id} style={{ ...styles.listItem, ...(isActive ? styles.listItemActiveGold : {}) }} onClick={() => onSelectBoard(id)}>
                <span style={styles.listItemText}>{b.name}</span>
                <button
                  style={styles.listItemDelete}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestConfirm(`Hapus papan "${b.name}"?`, () => onDeleteBoard(id));
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {wsData.boardOrder.length === 0 && <div style={styles.listEmpty}>Belum ada papan</div>}
        </div>
      </div>

      <div style={styles.tabGroup}>
        <div style={{ ...styles.tab, ...styles.tabMoss }}>
          <span>Catatan</span>
          <button style={styles.tabAdd} onClick={onAddNote} title="Tambah catatan">
            <Plus size={13} />
          </button>
        </div>
        <div style={styles.list}>
          {wsData.noteOrder.map((id) => {
            const n = wsData.notes[id];
            const isActive = wsData.active.type === "note" && wsData.active.id === id;
            return (
              <div key={id} style={{ ...styles.listItem, ...(isActive ? styles.listItemActiveMoss : {}) }} onClick={() => onSelectNote(id)}>
                <span style={styles.listItemText}>{n.title || "Tanpa judul"}</span>
                <button
                  style={styles.listItemDelete}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestConfirm(`Hapus catatan "${n.title}"?`, () => onDeleteNote(id));
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {wsData.noteOrder.length === 0 && <div style={styles.listEmpty}>Belum ada catatan</div>}
        </div>
      </div>

      <div style={styles.tabGroup}>
        <div style={{ ...styles.tab, ...styles.tabRose }}>
          <span>Moodboard</span>
          <button style={styles.tabAdd} onClick={onAddMoodboard} title="Tambah moodboard">
            <Plus size={13} />
          </button>
        </div>
        <div style={styles.list}>
          {wsData.moodboardOrder.map((id) => {
            const mb = wsData.moodboards[id];
            if (!mb) return null;
            const isActive = wsData.active.type === "moodboard" && wsData.active.id === id;
            return (
              <div key={id} style={{ ...styles.listItem, ...(isActive ? styles.listItemActiveRose : {}) }} onClick={() => onSelectMoodboard(id)}>
                <span style={styles.listItemText}>{mb.title || "Tanpa judul"}</span>
                <button
                  style={styles.listItemDelete}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestConfirm(`Hapus moodboard "${mb.title}"?`, () => onDeleteMoodboard(id));
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {wsData.moodboardOrder.length === 0 && <div style={styles.listEmpty}>Belum ada moodboard</div>}
        </div>
      </div>

      <div style={styles.tabGroup}>
        <div style={{ ...styles.tab, ...styles.tabViolet }}>
          <span>Mind Map</span>
          <button style={styles.tabAdd} onClick={onAddMindmap} title="Tambah mind map">
            <Plus size={13} />
          </button>
        </div>
        <div style={styles.list}>
          {wsData.mindmapOrder.map((id) => {
            const mm = wsData.mindmaps[id];
            if (!mm) return null;
            const isActive = wsData.active.type === "mindmap" && wsData.active.id === id;
            return (
              <div key={id} style={{ ...styles.listItem, ...(isActive ? styles.listItemActiveViolet : {}) }} onClick={() => onSelectMindmap(id)}>
                <span style={styles.listItemText}>{mm.title || "Tanpa judul"}</span>
                <button
                  style={styles.listItemDelete}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestConfirm(`Hapus mind map "${mm.title}"?`, () => onDeleteMindmap(id));
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {wsData.mindmapOrder.length === 0 && <div style={styles.listEmpty}>Belum ada mind map</div>}
        </div>
      </div>
    </aside>
  );
}

function TypeSelect({ value, options, qty, onChange, onQtyChange, onAddOption, onRenameOption, onDeleteOption, onRequestConfirm }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [managing, setManaging] = useState(false);
  const [editingType, setEditingType] = useState(null);
  const [editName, setEditName] = useState("");
  const committedQty = qty === undefined || qty === null || qty === "" ? 1 : qty;
  const [qtyDraft, setQtyDraft] = useState(committedQty);

  // Stay in sync whenever the committed value changes from outside (e.g.
  // after a confirmed save, or another surface updating the card).
  useEffect(() => {
    setQtyDraft(committedQty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [committedQty]);

  const confirmAdd = () => {
    const trimmed = name.trim();
    if (trimmed) {
      onAddOption(trimmed);
      onChange(trimmed);
    }
    setName("");
    setAdding(false);
  };

  const startEditType = (t) => {
    setEditingType(t);
    setEditName(t);
  };

  const confirmEditType = () => {
    const trimmed = editName.trim();
    if (trimmed && trimmed !== editingType && onRenameOption) onRenameOption(editingType, trimmed);
    setEditingType(null);
    setEditName("");
  };

  const requestDeleteType = (t) => {
    if (!onDeleteOption) return;
    const doDelete = () => onDeleteOption(t);
    if (onRequestConfirm) {
      onRequestConfirm(`Hapus jenis kartu "${t}"? Kartu yang memakainya akan kembali menjadi "Belum ditentukan".`, doDelete, { confirmLabel: "Hapus" });
    } else {
      doDelete();
    }
  };

  if (adding) {
    return (
      <div style={styles.typeAddRow}>
        <input
          style={styles.addTypeInput}
          placeholder="Nama jenis baru…"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && confirmAdd()}
          autoFocus
        />
        <button style={styles.addTypeConfirmBtn} onClick={confirmAdd} title="Tambahkan">
          <Check size={13} />
        </button>
        <button
          style={styles.addTypeCancelBtn}
          onClick={() => {
            setName("");
            setAdding(false);
          }}
          title="Batal"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  const canManage = (onRenameOption || onDeleteOption) && options.length > 0;

  return (
    <div style={styles.typeSelectWrap}>
      <div style={styles.typeSelectRow}>
        <select
          style={styles.typeSelect}
          value={value || ""}
          onChange={(e) => {
            if (e.target.value === "__add_new__") {
              setAdding(true);
              return;
            }
            onChange(e.target.value);
          }}
        >
          <option value="">Pilih jenis kartu…</option>
          {options.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          <option value="__add_new__">+ Tambah jenis baru…</option>
        </select>
        {onQtyChange && (
          <input
            type="number"
            min={1}
            style={styles.typeQtyInput}
            value={qtyDraft === "" ? "" : qtyDraft}
            placeholder="1"
            title="Jumlah (input manual, tidak terakumulasi dengan kartu lain)"
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") {
                setQtyDraft("");
                return;
              }
              const n = parseInt(raw, 10);
              setQtyDraft(Number.isFinite(n) && n > 0 ? n : 1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={() => {
              // Left blank -> silently default to 1, exactly as if the person had typed it.
              const finalVal = qtyDraft === "" ? 1 : qtyDraft;
              if (finalVal === committedQty) {
                setQtyDraft(finalVal);
                return;
              }
              // Editing an already-saved quantity needs an explicit
              // simpan/batal confirmation. New (not-yet-created) cards don't
              // get one — nothing's saved yet, so onRequestConfirm is omitted
              // for that draft row.
              if (onRequestConfirm) {
                onRequestConfirm(`Simpan jumlah baru "${finalVal}" untuk kartu ini?`, () => onQtyChange(finalVal), {
                  confirmLabel: "Simpan",
                  onCancel: () => setQtyDraft(committedQty),
                });
              } else {
                onQtyChange(finalVal);
              }
            }}
          />
        )}
        {canManage && (
          <button
            type="button"
            style={{ ...styles.manageTypesBtn, ...(managing ? styles.manageTypesBtnActive : {}) }}
            onClick={() => setManaging((v) => !v)}
            title="Kelola jenis kartu"
            aria-label="Kelola jenis kartu"
          >
            <Settings size={13} />
          </button>
        )}
      </div>

      {managing && canManage && (
        <div style={styles.manageTypesPanel}>
          <div style={styles.manageTypesTitle}>Kelola Jenis Kartu</div>
          <div style={styles.manageTypesList}>
            {options.map((t) => (
              <div key={t} style={styles.manageTypeRow}>
                {editingType === t ? (
                  <>
                    <input
                      style={styles.manageTypeInput}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && confirmEditType()}
                      autoFocus
                    />
                    <button style={styles.addTypeConfirmBtn} onClick={confirmEditType} title="Simpan">
                      <Check size={12} />
                    </button>
                    <button style={styles.addTypeCancelBtn} onClick={() => setEditingType(null)} title="Batal">
                      <X size={12} />
                    </button>
                  </>
                ) : (
                  <>
                    <span style={styles.manageTypeName}>{t}</span>
                    {onRenameOption && (
                      <button style={styles.manageTypeIconBtn} onClick={() => startEditType(t)} title="Ubah nama">
                        <Pencil size={12} />
                      </button>
                    )}
                    {onDeleteOption && (
                      <button style={styles.manageTypeIconBtnDanger} onClick={() => requestDeleteType(t)} title="Hapus jenis ini">
                        <Trash2 size={12} />
                      </button>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CreatedDateEditor({ createdAt, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draftDate, setDraftDate] = useState(() => toDateInputValue(createdAt));

  useEffect(() => {
    setDraftDate(toDateInputValue(createdAt));
  }, [createdAt]);

  const save = () => {
    if (draftDate) {
      const newTs = resolveManualCreatedAt(draftDate);
      if (newTs !== createdAt) onChange(newTs);
    }
    setEditing(false);
  };

  const cancel = () => {
    setDraftDate(toDateInputValue(createdAt));
    setEditing(false);
  };

  if (editing) {
    return (
      <div style={styles.startDateRow}>
        <input
          type="date"
          style={styles.startDateInput}
          value={draftDate}
          autoFocus
          onChange={(e) => setDraftDate(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
        <button style={styles.addTypeConfirmBtn} onClick={save} title="Simpan tanggal">
          <Check size={12} />
        </button>
        <button style={styles.addTypeCancelBtn} onClick={cancel} title="Batal">
          <X size={12} />
        </button>
        <span style={styles.durationHint}>{startDateHint(draftDate)}</span>
      </div>
    );
  }

  return (
    <div style={styles.createdDateLabel}>
      <Calendar size={11} />
      <span>{formatCreatedDate(createdAt)}</span>
      <button style={styles.dateEditBtn} onClick={() => setEditing(true)} title="Ubah tanggal mulai (boleh tanggal lampau atau mendatang)">
        <Pencil size={11} />
      </button>
    </div>
  );
}

// Inline card-title editor: click the pencil to rename an existing card
// without losing its checked state, duration, or other fields. Enter/blur
// saves, Escape reverts.
function CardTitle({ text, checked, priority, fromCalendar, checkboxDisabled, onToggleCheck, onSave, onRequestDelete, onTogglePriority, canMoveLeft, canMoveRight, onMoveLeft, onMoveRight }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);

  useEffect(() => {
    if (!editing) setDraft(text);
  }, [text, editing]);

  const save = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== text) onSave(trimmed);
    else setDraft(text);
  };

  const cancel = () => {
    setDraft(text);
    setEditing(false);
  };

  return (
    <div style={styles.cardTop}>
      {editing ? (
        <input
          style={styles.cardTitleInput}
          value={draft}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") cancel();
          }}
          onBlur={save}
        />
      ) : (
        <label style={styles.checkLabel}>
          {checkboxDisabled ? (
            <Check size={13} style={styles.cardDoneIcon} title="Otomatis selesai di kolom ini" />
          ) : (
            <input type="checkbox" checked={!!checked} onChange={onToggleCheck} style={styles.checkbox} />
          )}
          <span style={{ ...styles.cardText, ...(checked ? styles.cardTextDone : {}) }}>{text}</span>
          {fromCalendar && (
            <Star size={12} fill="#F5B400" color="#F5B400" style={styles.calendarStarBadge} title="Kartu spesial dari Rencana Tahunan / Kalender" />
          )}
        </label>
      )}
      <div style={styles.cardTopActions}>
        <button
          style={{ ...styles.cardMoveBtn, ...(canMoveLeft ? {} : styles.cardMoveBtnDisabled) }}
          onClick={onMoveLeft}
          disabled={!canMoveLeft}
          title="Pindah ke kolom sebelumnya"
          aria-label="Pindah ke kolom sebelumnya"
        >
          <ChevronLeft size={14} />
        </button>
        <button
          style={{ ...styles.cardMoveBtn, ...(canMoveRight ? {} : styles.cardMoveBtnDisabled) }}
          onClick={onMoveRight}
          disabled={!canMoveRight}
          title="Pindah ke kolom berikutnya"
          aria-label="Pindah ke kolom berikutnya"
        >
          <ChevronRight size={14} />
        </button>
        <button
          style={{ ...styles.cardPriorityBtn, ...(priority ? styles.cardPriorityBtnActive : {}) }}
          onClick={onTogglePriority}
          title={priority ? "Batalkan prioritas tinggi" : "Tandai prioritas tinggi — dipin ke atas"}
          aria-label={priority ? "Batalkan prioritas tinggi" : "Tandai prioritas tinggi"}
        >
          <Flag size={13} fill={priority ? "#EF4444" : "none"} />
        </button>
        {!editing && (
          <button style={styles.cardEditBtn} onClick={() => setEditing(true)} title="Ubah nama kartu" aria-label="Ubah nama kartu">
            <Pencil size={13} />
          </button>
        )}
        <button style={styles.cardDelete} onClick={onRequestDelete} title="Hapus kartu" aria-label="Hapus kartu">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

function BoardView({ board, members, cardTypes, onAddCardType, onRenameCardType, onDeleteCardType, isAdmin, currentUsername, onRename, onAddCard, onDeleteCard, onMoveCard, onUpdateCard, onToggleCheck, onTogglePriority, onRequestConfirm, dragCard, setDragCard, intakeBoardId, canSetIntake, onSetIntake, onToggleAccept }) {
  const [drafts, setDrafts] = useState({});
  const [dragOverCol, setDragOverCol] = useState(null);
  // Papan bulanan: setiap bulan punya kolom & kartunya sendiri. Dibuka
  // default ke bulan berjalan; berpindah bulan hanya mengganti tampilan,
  // bulan lain tetap tersimpan persis seperti terakhir ditinggalkan.
  const [viewMonth, setViewMonth] = useState(() => currentMonthKey());
  const monthBoard = getMonthBoard(board, viewMonth);
  const thisMonthKey = currentMonthKey();
  const { year: viewYear } = parseMonthKey(viewMonth);

  // Pencarian kartu: menyaring kartu di bulan yang sedang dilihat, dan
  // menunjukkan bulan lain yang juga punya kartu cocok supaya bisa dilompati.
  const [searchQuery, setSearchQuery] = useState("");
  const searching = searchQuery.trim().length > 0;
  const otherMonthMatches = searching
    ? Object.keys(board.monthly || {})
        .filter((mk) => mk !== viewMonth)
        .sort()
        .map((mk) => {
          const mb = board.monthly[mk];
          const cards = mb && mb.cards ? Object.values(mb.cards) : [];
          return { key: mk, count: cards.filter((cd) => cardMatchesQuery(cd, searchQuery)).length };
        })
        .filter((m) => m.count > 0)
    : [];
  const totalMatchesThisMonth = searching
    ? monthBoard.columns.reduce((sum, col) => sum + col.cardIds.filter((id) => monthBoard.cards[id] && cardMatchesQuery(monthBoard.cards[id], searchQuery)).length, 0)
    : 0;

  const draft = (colId) => drafts[colId] || { text: "", amount: "", unit: "hari", involvedMembers: [], cardType: "", qty: 1, startDate: "" };
  const setDraft = (colId, patch) => setDrafts((d) => ({ ...d, [colId]: { ...draft(colId), ...patch } }));

  const toggleDraftMember = (colId, name) => {
    const dr = draft(colId);
    const has = dr.involvedMembers.includes(name);
    setDraft(colId, { involvedMembers: has ? dr.involvedMembers.filter((m) => m !== name) : [...dr.involvedMembers, name] });
  };

  const submit = (colId) => {
    const dr = draft(colId);
    if (!dr.text.trim() && !dr.cardType) return; // need at least a name or a chosen type to create something
    // Default duration is 1 day when the person doesn't set one explicitly.
    const duration = dr.amount ? { amount: Number(dr.amount), unit: dr.unit } : { amount: 1, unit: "hari" };
    // Only fall back to the creator's own username when nobody was
    // explicitly picked from the chip list — if members were chosen
    // (by an admin), that explicit choice is respected as-is.
    const involvedMembers = dr.involvedMembers.length > 0 ? dr.involvedMembers : currentUsername ? [currentUsername] : [];
    const createdAt = resolveManualCreatedAt(dr.startDate);
    onAddCard(board.id, viewMonth, colId, dr.text, duration, involvedMembers, dr.cardType, dr.qty, createdAt);
    setDrafts((d) => ({ ...d, [colId]: { text: "", amount: "", unit: "hari", involvedMembers: [], cardType: "", qty: 1, startDate: "" } }));
  };

  const toggleCardMember = (boardId, cid, currentList, name) => {
    const has = currentList.includes(name);
    onUpdateCard(boardId, viewMonth, cid, { involvedMembers: has ? currentList.filter((m) => m !== name) : [...currentList, name] });
  };

  return (
    <div style={styles.boardWrap}>
      <input className="rw-board-title" style={styles.boardTitle} value={board.name} onChange={(e) => onRename(board.id, e.target.value)} />

      {intakeBoardId === board.id ? (
        <div style={styles.intakeBadge}>
          <Inbox size={13} /> Papan penerima pengajuan — pengajuan dari luar tim masuk ke kolom pertama papan ini
        </div>
      ) : (
        canSetIntake && (
          <div>
            <button style={styles.intakeBtn} onClick={() => onSetIntake(board.id)} title="Pengajuan dari akun submitter akan otomatis masuk ke kolom pertama papan ini">
              <Inbox size={13} /> Jadikan papan penerima pengajuan
            </button>
          </div>
        )
      )}

      <div style={styles.monthTabRow}>
        <button style={styles.monthNavBtn} onClick={() => setViewMonth((m) => shiftMonthKey(m, -1))} title="Bulan sebelumnya" aria-label="Bulan sebelumnya">
          ‹
        </button>
        <div className="rw-month-scroll" style={styles.monthTabScroll}>
          {MONTH_NAMES_ID.map((label, idx) => {
            const key = monthKeyOf(viewYear, idx);
            const isActive = key === viewMonth;
            const isRealCurrent = key === thisMonthKey;
            return (
              <button
                key={key}
                style={{ ...styles.monthTab, ...(isActive ? styles.monthTabActive : {}) }}
                onClick={() => setViewMonth(key)}
                title={isRealCurrent ? `${label} ${viewYear} · bulan berjalan` : `${label} ${viewYear}`}
              >
                {label.slice(0, 3)}
                {isRealCurrent && <span style={styles.monthTabDot} />}
              </button>
            );
          })}
        </div>
        <button style={styles.monthNavBtn} onClick={() => setViewMonth((m) => shiftMonthKey(m, 1))} title="Bulan berikutnya" aria-label="Bulan berikutnya">
          ›
        </button>
        <span style={styles.monthTabLabel}>{monthKeyLabel(viewMonth)}</span>
      </div>

      <div style={styles.searchWrap}>
        <div style={styles.searchBox}>
          <Search size={15} style={styles.searchIcon} />
          <input
            style={styles.searchInput}
            type="text"
            placeholder="Cari kartu (nama, jenis, atau anggota)…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setSearchQuery("")}
            aria-label="Cari kartu"
          />
          {searching && (
            <button style={styles.searchClearBtn} onClick={() => setSearchQuery("")} title="Hapus pencarian" aria-label="Hapus pencarian">
              <X size={14} />
            </button>
          )}
        </div>
        {searching && (
          <div style={styles.searchMeta}>
            <span>
              {totalMatchesThisMonth} kartu cocok di {monthKeyLabel(viewMonth)}
            </span>
            {otherMonthMatches.length > 0 && (
              <span style={styles.searchOtherMonths}>
                · juga ada di:
                {otherMonthMatches.map((m) => (
                  <button key={m.key} style={styles.searchMonthChip} onClick={() => setViewMonth(m.key)} title={`Buka ${monthKeyLabel(m.key)}`}>
                    {monthKeyLabel(m.key)} ({m.count})
                  </button>
                ))}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="rw-columns-row" style={styles.columnsRow}>
        {monthBoard.columns.map((col, colIndex) => (
          <div
            key={col.id}
            className="rw-column"
            style={{ ...styles.column, borderTop: `3px solid ${columnDotColor(colIndex)}`, ...(dragOverCol === col.id ? styles.columnDragOver : {}) }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverCol(col.id);
            }}
            onDragLeave={() => setDragOverCol((c) => (c === col.id ? null : c))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverCol(null);
              if (dragCard) {
                onMoveCard(board.id, viewMonth, dragCard.colId, col.id, dragCard.cardId);
                setDragCard(null);
              }
            }}
          >
            <div style={styles.columnHead}>
              <span style={{ ...styles.columnDot, background: columnDotColor(colIndex) }} />
              <span style={{ ...styles.columnTitle, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{col.name}</span>
              <span style={{ ...styles.columnCountBadge, color: columnDotColor(colIndex) }}>{searching ? `${col.cardIds.filter((id) => monthBoard.cards[id] && cardMatchesQuery(monthBoard.cards[id], searchQuery)).length}/${col.cardIds.length}` : col.cardIds.length}</span>
            </div>

            <div className="rw-card-stack" style={styles.cardStack}>
              {col.cardIds.map((cid) => {
                const card = monthBoard.cards[cid];
                if (!card) return null;
                if (searching && !cardMatchesQuery(card, searchQuery)) return null;
                const info = getDurationInfo(card);
                const involved = card.involvedMembers || [];
                const accentColor = info ? (info.status === "overdue" ? "#EF4444" : info.status === "due_soon" ? "#F59E0B" : "#10B981") : "transparent";
                return (
                  <div
                    key={cid}
                    draggable
                    onDragStart={() => setDragCard({ cardId: cid, colId: col.id })}
                    onDragEnd={() => setDragCard(null)}
                    className="rw-card"
                    style={{
                      ...styles.card,
                      borderLeft: `3px solid ${card.priority ? "#EF4444" : accentColor}`,
                      ...(card.priority ? styles.cardPriority : {}),
                    }}
                  >
                    <CardTitle
                      text={card.text}
                      checked={colIndex === 2 ? true : card.checked}
                      checkboxDisabled={colIndex === 2}
                      priority={card.priority}
                      fromCalendar={!!card.fromCalendar}
                      onToggleCheck={() => onToggleCheck(board.id, viewMonth, col.id, cid)}
                      onTogglePriority={() => onTogglePriority(board.id, viewMonth, col.id, cid)}
                      onSave={(newText) => onUpdateCard(board.id, viewMonth, cid, { text: newText })}
                      onRequestDelete={() => onRequestConfirm("Hapus kartu ini?", () => onDeleteCard(board.id, viewMonth, cid))}
                      canMoveLeft={colIndex > 0}
                      canMoveRight={colIndex < monthBoard.columns.length - 1}
                      onMoveLeft={() => {
                        const target = monthBoard.columns[colIndex - 1];
                        if (target) onMoveCard(board.id, viewMonth, col.id, target.id, cid);
                      }}
                      onMoveRight={() => {
                        const target = monthBoard.columns[colIndex + 1];
                        if (target) onMoveCard(board.id, viewMonth, col.id, target.id, cid);
                      }}
                    />

                    {card.requestId && (
                      <div
                        style={styles.requestBlock}
                        // Kartu bisa di-drag; selama kursor di blok ini, drag dimatikan agar teks bisa diblok & disalin.
                        onMouseEnter={(e) => e.currentTarget.closest(".rw-card")?.setAttribute("draggable", "false")}
                        onMouseLeave={(e) => e.currentTarget.closest(".rw-card")?.setAttribute("draggable", "true")}
                      >
                        <div style={styles.requestHead}>
                          <Inbox size={11} /> Pengajuan dari <strong>{card.requester}</strong>
                        </div>
                        {card.neededBy && <div style={styles.requestMeta}>Dibutuhkan: {formatDateInput(card.neededBy)}</div>}
                        {(card.description || safeHref(card.link)) && (
                          <details style={styles.requestDetails}>
                            <summary style={styles.requestSummary}>Detail permintaan</summary>
                            {card.description && <div style={styles.requestDesc}>{card.description}</div>}
                            {safeHref(card.link) && (
                              <a href={card.link} target="_blank" rel="noopener noreferrer" style={styles.requestLink}>
                                Link referensi
                              </a>
                            )}
                            <div style={{ marginTop: 6 }}>
                              <CopyButton text={[card.description, card.link].filter(Boolean).join("\n")} />
                            </div>
                          </details>
                        )}
                      </div>
                    )}

                    <CreatedDateEditor createdAt={card.createdAt} onChange={(ts) => onUpdateCard(board.id, viewMonth, cid, { createdAt: ts })} />

                    <TypeSelect
                      value={card.cardType}
                      options={cardTypes}
                      qty={card.qty}
                      onChange={(v) => onUpdateCard(board.id, viewMonth, cid, { cardType: v })}
                      onQtyChange={(v) => onUpdateCard(board.id, viewMonth, cid, { qty: v === "" ? "" : Number(v) })}
                      onAddOption={onAddCardType}
                      onRenameOption={onRenameCardType}
                      onDeleteOption={onDeleteCardType}
                      onRequestConfirm={onRequestConfirm}
                    />

                    <div style={styles.involvedLabel}>Tim terlibat</div>
                    {isAdmin ? (
                      <div style={styles.chipRow}>
                        {members.map((m) => {
                          const active = involved.includes(m);
                          return (
                            <button key={m} style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }} onClick={() => toggleCardMember(board.id, cid, involved, m)}>
                              {m}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={styles.chipRow}>
                        {involved.length ? (
                          involved.map((m) => (
                            <span key={m} style={{ ...styles.chip, ...styles.chipActive, cursor: "default" }}>
                              {m}
                            </span>
                          ))
                        ) : (
                          <span style={styles.assigneeReadonly}>Belum ada yang terlibat</span>
                        )}
                      </div>
                    )}

                    {card.requestId &&
                      (involved.includes(currentUsername) ? (
                        <button style={styles.acceptedBtn} onClick={() => onToggleAccept(board.id, viewMonth, cid)} title="Klik untuk membatalkan penerimaan">
                          ✓ Kamu menerima ini · Batalkan
                        </button>
                      ) : (
                        <button style={styles.acceptBtn} onClick={() => onToggleAccept(board.id, viewMonth, cid)}>
                          Terima pekerjaan
                        </button>
                      ))}

                    {info && <span style={{ ...styles.durationPill, ...(info.status === "overdue" ? styles.durationOverdue : {}), ...(info.status === "due_soon" ? styles.durationDueSoon : {}) }}>⏱ {info.text}</span>}
                    {!info && card.duration && <span style={styles.durationPill}>⏱ Menunggu dimulai</span>}
                  </div>
                );
              })}
            </div>

            {colIndex === 0 && (
              <div style={styles.addCardRow}>
                <input style={styles.addCardInput} placeholder="Tulis kartu baru…" value={draft(col.id).text} onChange={(e) => setDraft(col.id, { text: e.target.value })} onKeyDown={(e) => e.key === "Enter" && submit(col.id)} />

                <div style={styles.startDateRow}>
                  <input
                    type="date"
                    style={styles.startDateInput}
                    value={draft(col.id).startDate}
                    onChange={(e) => setDraft(col.id, { startDate: e.target.value })}
                    title="Tanggal mulai manual — boleh tanggal yang sudah lewat atau tanggal mendatang"
                  />
                  <span style={styles.durationHint}>{startDateHint(draft(col.id).startDate)}</span>
                </div>

                <TypeSelect
                  value={draft(col.id).cardType}
                  options={cardTypes}
                  qty={draft(col.id).qty}
                  onChange={(v) => setDraft(col.id, { cardType: v })}
                  onQtyChange={(v) => setDraft(col.id, { qty: v })}
                  onAddOption={onAddCardType}
                  onRenameOption={onRenameCardType}
                  onDeleteOption={onDeleteCardType}
                  onRequestConfirm={onRequestConfirm}
                />

                {isAdmin ? (
                  <div>
                    <div style={styles.involvedLabel}>Tim terlibat</div>
                    <div style={styles.chipRow}>
                      {members.map((m) => {
                        const active = draft(col.id).involvedMembers.includes(m);
                        return (
                          <button key={m} style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }} onClick={() => toggleDraftMember(col.id, m)}>
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div style={styles.assigneeReadonlyHint}>Kamu otomatis tercatat sebagai tim terlibat karena membuat kartu ini. Admin bisa menambah anggota lain.</div>
                )}

                <div className="rw-duration-row" style={styles.durationRow}>
                  <input style={styles.durationInput} type="number" min="1" placeholder="1" value={draft(col.id).amount} onChange={(e) => setDraft(col.id, { amount: e.target.value })} />
                  <select style={styles.durationSelect} value={draft(col.id).unit} onChange={(e) => setDraft(col.id, { unit: e.target.value })}>
                    <option value="menit">Menit</option>
                    <option value="jam">Jam</option>
                    <option value="hari">Hari</option>
                  </select>
                  <span style={styles.durationHint}>kosongkan = 1 hari</span>
                  <button style={styles.submitCardBtn} onClick={() => submit(col.id)} title="Tambahkan kartu" aria-label="Tambahkan kartu">
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function NoteView({ note, onUpdate }) {
  return (
    <div style={styles.noteWrap}>
      <input style={styles.noteTitle} value={note.title} onChange={(e) => onUpdate(note.id, { title: e.target.value })} placeholder="Judul catatan" />
      <div style={styles.noteMeta}>Diperbarui {new Date(note.updatedAt).toLocaleString("id-ID")}</div>
      <textarea style={styles.noteBody} value={note.content} onChange={(e) => onUpdate(note.id, { content: e.target.value })} placeholder="Mulai menulis di sini…" />
    </div>
  );
}

// Aggregates one month's data across every board into: overall
// done/inProgress/todo counts, per-jenis-kartu totals, and per-anggota
// counts (kartu sedang dikerjakan & selesai, mengikuti filter jenis kartu).
function computeMonthInsight(wsData, monthKey, typeFilter) {
  let done = 0;
  let inProgress = 0;
  let todo = 0;
  const typeStats = {};
  const memberStats = {};

  wsData.boardOrder.forEach((bid) => {
    const board = wsData.boards[bid];
    const mb = board && board.monthly ? board.monthly[monthKey] : null;
    if (!mb) return;
    mb.columns.forEach((col, idx) => {
      col.cardIds.forEach((cid) => {
        const card = mb.cards[cid];
        if (!card) return;
        const qty = Number(card.qty) > 0 ? Number(card.qty) : 1;
        if (idx === 0) todo += qty;
        else if (idx === 1) inProgress += qty;
        else if (idx === 2) done += qty;

        const type = card.cardType || "Belum ditentukan";
        if (!typeStats[type]) typeStats[type] = { todo: 0, inProgress: 0, done: 0, total: 0 };
        typeStats[type].total += qty;
        if (idx === 0) typeStats[type].todo += qty;
        else if (idx === 1) typeStats[type].inProgress += qty;
        else if (idx === 2) typeStats[type].done += qty;

        if (idx === 1 || idx === 2) {
          if (typeFilter !== "__all__" && type !== typeFilter) return;
          const involved = card.involvedMembers && card.involvedMembers.length ? card.involvedMembers : [];
          involved.forEach((name) => {
            if (!memberStats[name]) memberStats[name] = { done: 0, inProgress: 0 };
            if (idx === 2) memberStats[name].done += qty;
            else memberStats[name].inProgress += qty;
          });
        }
      });
    });
  });

  return { done, inProgress, todo, typeStats, memberStats };
}

// Total kartu for one metric ("__all__" = seluruh jenis, or a specific jenis
// kartu) within one month, across every board — this is what the comparison
// chart plots per month. Weighted by each card's manual qty (jumlah), not a
// flat 1 per card.
function countMonthMetric(wsData, monthKey, metric) {
  let count = 0;
  wsData.boardOrder.forEach((bid) => {
    const board = wsData.boards[bid];
    const mb = board && board.monthly ? board.monthly[monthKey] : null;
    if (!mb) return;
    mb.columns.forEach((col) => {
      col.cardIds.forEach((cid) => {
        const card = mb.cards[cid];
        if (!card) return;
        const qty = Number(card.qty) > 0 ? Number(card.qty) : 1;
        const type = card.cardType || "Belum ditentukan";
        if (metric === "__all__" || type === metric) count += qty;
      });
    });
  });
  return count;
}

// Every month key with at least some data anywhere in this workspace,
// sorted chronologically, always including the current real month even
// when it's still empty (so the picker never starts out blank).
function listWorkspaceMonths(wsData) {
  const keys = new Set([currentMonthKey()]);
  wsData.boardOrder.forEach((bid) => {
    const board = wsData.boards[bid];
    if (!board || !board.monthly) return;
    Object.keys(board.monthly).forEach((mk) => keys.add(mk));
  });
  return Array.from(keys).sort();
}

// Simple vertical bar chart (plain divs, no chart library) comparing one
// metric across several months.
function MonthCompareChart({ months, values }) {
  const max = Math.max(1, ...values);
  return (
    <div style={styles.compareChart}>
      {months.map((mk, i) => {
        const v = values[i];
        const pct = Math.max(4, Math.round((v / max) * 100));
        return (
          <div key={mk} style={styles.compareBarCol}>
            <div style={styles.compareBarValue}>{v}</div>
            <div style={styles.compareBarTrack}>
              <div style={{ ...styles.compareBarFill, height: `${pct}%` }} />
            </div>
            <div style={styles.compareBarLabel}>{monthKeyLabel(mk)}</div>
          </div>
        );
      })}
    </div>
  );
}

function InsightView({ wsData }) {
  const monthsWithAny = listWorkspaceMonths(wsData);
  const [mode, setMode] = useState("bulan"); // "bulan" | "bandingkan"
  const [month, setMonth] = useState(() => currentMonthKey());
  const [typeFilter, setTypeFilter] = useState("__all__");
  const [compareMonths, setCompareMonths] = useState(() => {
    const idx = monthsWithAny.indexOf(currentMonthKey());
    const start = Math.max(0, idx - 2);
    return monthsWithAny.slice(start, idx + 1);
  });
  const [compareMetric, setCompareMetric] = useState("__all__");

  const { done, inProgress, todo, typeStats, memberStats } = computeMonthInsight(wsData, month, typeFilter);
  const total = done + inProgress;
  const donePct = total ? Math.round((done / total) * 100) : 0;
  const inProgressPct = total ? 100 - donePct : 0;
  const boardCount = wsData.boardOrder.length;

  const typeOptions = Array.from(new Set([...(wsData.cardTypes || []), ...Object.keys(typeStats)]));
  const totalKartuKeseluruhan = Object.values(typeStats).reduce((s, v) => s + v.total, 0);
  const selectedTypeStats = typeFilter === "__all__" ? null : typeStats[typeFilter] || { todo: 0, inProgress: 0, done: 0, total: 0 };

  const memberRows = Object.entries(memberStats)
    .map(([name, v]) => ({ name, ...v, total: v.done + v.inProgress }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const summaryText = (() => {
    if (total === 0 && todo === 0) return null;
    if (total === 0) {
      return `Ada ${todo} pekerjaan yang belum mulai dikerjakan di ${boardCount} papan pada ${monthKeyLabel(month)}. Belum ada yang berjalan atau selesai.`;
    }
    let mood;
    if (donePct >= 75) mood = "Capaian kerja sangat baik — sebagian besar pekerjaan sudah tuntas.";
    else if (donePct >= 40) mood = "Progres berjalan cukup seimbang antara yang selesai dan yang masih berjalan.";
    else mood = "Sebagian besar pekerjaan masih dalam proses pengerjaan.";
    return `Dari total ${total} pekerjaan di ${boardCount} papan pada ${monthKeyLabel(month)}, tim telah menyelesaikan ${done} pekerjaan (${donePct}%), sementara ${inProgress} pekerjaan (${inProgressPct}%) masih dalam pengerjaan.${todo ? ` Ada juga ${todo} pekerjaan lain yang belum dimulai.` : ""} ${mood}`;
  })();

  const toggleCompareMonth = (mk) => {
    setCompareMonths((list) => (list.includes(mk) ? list.filter((m) => m !== mk) : [...list, mk].sort()));
  };

  return (
    <div style={styles.insightWrap}>
      <div style={styles.insightHeaderRow}>
        <h2 style={styles.insightTitle}>Insight</h2>
        <div style={styles.insightModeToggle}>
          <button style={{ ...styles.insightModeBtn, ...(mode === "bulan" ? styles.insightModeBtnActive : {}) }} onClick={() => setMode("bulan")}>
            Rekap bulanan
          </button>
          <button style={{ ...styles.insightModeBtn, ...(mode === "bandingkan" ? styles.insightModeBtnActive : {}) }} onClick={() => setMode("bandingkan")}>
            Bandingkan bulan
          </button>
        </div>
      </div>

      {mode === "bulan" ? (
        <>
          <div style={styles.insightSubtitle}>
            Rekap pekerjaan sedang dikerjakan dan selesai, dari seluruh papan di ruang ini, untuk bulan yang dipilih.
          </div>

          <div style={styles.monthPickerRow}>
            <button style={styles.monthNavBtn} onClick={() => setMonth((m) => shiftMonthKey(m, -1))} title="Bulan sebelumnya">
              ‹
            </button>
            <select style={styles.insightTypeSelect} value={month} onChange={(e) => setMonth(e.target.value)}>
              {monthsWithAny.map((mk) => (
                <option key={mk} value={mk}>
                  {monthKeyLabel(mk)}
                </option>
              ))}
            </select>
            <button style={styles.monthNavBtn} onClick={() => setMonth((m) => shiftMonthKey(m, 1))} title="Bulan berikutnya">
              ›
            </button>
          </div>

          {total === 0 ? (
            <div style={styles.insightEmpty}>{summaryText || `Belum ada pekerjaan yang sedang dikerjakan atau selesai pada ${monthKeyLabel(month)}.`}</div>
          ) : (
            <>
              <div style={styles.insightBody}>
                <div
                  style={{
                    ...styles.donutOuter,
                    background: `conic-gradient(#10B981 0 ${donePct}%, #3B82F6 ${donePct}% 100%)`,
                  }}
                >
                  <div style={styles.donutInner}>
                    <div style={styles.donutTotal}>{total}</div>
                    <div style={styles.donutTotalLabel}>Total kartu</div>
                  </div>
                </div>

                <div style={styles.insightStats}>
                  <div style={styles.statCard}>
                    <div style={{ ...styles.statDot, background: "#10B981" }} />
                    <div>
                      <div style={styles.statNumber}>{done}</div>
                      <div style={styles.statLabel}>Selesai ({donePct}%)</div>
                    </div>
                  </div>
                  <div style={styles.statCard}>
                    <div style={{ ...styles.statDot, background: "#3B82F6" }} />
                    <div>
                      <div style={styles.statNumber}>{inProgress}</div>
                      <div style={styles.statLabel}>Sedang Dikerjakan ({inProgressPct}%)</div>
                    </div>
                  </div>
                </div>
              </div>

              <div style={styles.insightSummaryCard}>
                <div style={styles.insightSummaryLabel}>Resume Capaian Kerja</div>
                <div style={styles.insightSummaryText}>{summaryText}</div>
              </div>
            </>
          )}

          <div style={styles.insightSectionDivider} />

          <div style={styles.insightSectionHeader}>
            <h3 style={styles.insightSectionTitle}>
              <Tags size={16} /> Total kartu per jenis
            </h3>
            <select style={styles.insightTypeSelect} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="__all__">Semua jenis ({totalKartuKeseluruhan})</option>
              {typeOptions.map((t) => (
                <option key={t} value={t}>
                  {t} ({typeStats[t] ? typeStats[t].total : 0})
                </option>
              ))}
            </select>
          </div>

          {typeOptions.length === 0 ? (
            <div style={styles.insightEmpty}>Belum ada kartu dengan jenis tertentu pada bulan ini.</div>
          ) : typeFilter === "__all__" ? (
            <div style={styles.insightTypeGrid}>
              {typeOptions.map((t) => (
                <div key={t} style={styles.insightTypeCard}>
                  <div style={styles.insightTypeCardCount}>{typeStats[t] ? typeStats[t].total : 0}</div>
                  <div style={styles.insightTypeCardName}>{t}</div>
                </div>
              ))}
            </div>
          ) : (
            <div style={styles.insightTypeGrid}>
              <div style={{ ...styles.insightTypeCard, ...styles.insightTypeCardHighlight }}>
                <div style={styles.insightTypeCardCount}>{selectedTypeStats.total}</div>
                <div style={styles.insightTypeCardName}>Total “{typeFilter}”</div>
              </div>
              <div style={styles.insightTypeCard}>
                <div style={styles.insightTypeCardCount}>{selectedTypeStats.done}</div>
                <div style={styles.insightTypeCardName}>Selesai</div>
              </div>
              <div style={styles.insightTypeCard}>
                <div style={styles.insightTypeCardCount}>{selectedTypeStats.inProgress}</div>
                <div style={styles.insightTypeCardName}>Sedang dikerjakan</div>
              </div>
              <div style={styles.insightTypeCard}>
                <div style={styles.insightTypeCardCount}>{selectedTypeStats.todo}</div>
                <div style={styles.insightTypeCardName}>Belum dikerjakan</div>
              </div>
            </div>
          )}

          <div style={styles.insightSectionDivider} />

          <div style={styles.insightSectionHeader}>
            <h3 style={styles.insightSectionTitle}>
              <Users size={16} /> Progres per tim/anggota
            </h3>
          </div>
          <div style={styles.insightSubtitleSmall}>
            {typeFilter === "__all__" ? "Seluruh jenis kartu" : `Jenis kartu: ${typeFilter}`} · {monthKeyLabel(month)} · kartu sedang dikerjakan & selesai
          </div>

          {memberRows.length === 0 ? (
            <div style={styles.insightEmpty}>Belum ada anggota yang tercatat pada kartu berjalan atau selesai bulan ini.</div>
          ) : (
            <div style={styles.memberStatsTable}>
              {memberRows.map((m) => {
                const pct = m.total ? Math.round((m.done / m.total) * 100) : 0;
                return (
                  <div key={m.name} style={styles.memberStatsRow}>
                    <div style={styles.memberStatsName}>{m.name}</div>
                    <div style={styles.memberStatsBarTrack}>
                      <div style={{ ...styles.memberStatsBarFill, width: `${pct}%` }} />
                    </div>
                    <div style={styles.memberStatsNums}>
                      <span style={styles.memberStatsDone}>{m.done} selesai</span>
                      <span style={styles.memberStatsProgress}>{m.inProgress} dikerjakan</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div style={styles.insightSubtitle}>Bandingkan jumlah kartu antar bulan — pilih dua bulan atau lebih, lalu pilih apa yang ingin dilihat (total kartu, atau satu jenis kartu tertentu).</div>

          <div style={styles.compareControls}>
            <div style={styles.compareMonthPicker}>
              {monthsWithAny.map((mk) => {
                const active = compareMonths.includes(mk);
                return (
                  <button key={mk} style={{ ...styles.compareMonthChip, ...(active ? styles.compareMonthChipActive : {}) }} onClick={() => toggleCompareMonth(mk)}>
                    {monthKeyLabel(mk)}
                  </button>
                );
              })}
            </div>
            <select style={styles.insightTypeSelect} value={compareMetric} onChange={(e) => setCompareMetric(e.target.value)}>
              <option value="__all__">Total kartu (semua jenis)</option>
              {(wsData.cardTypes || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {compareMonths.length < 2 ? (
            <div style={styles.insightEmpty}>Pilih minimal 2 bulan untuk dibandingkan.</div>
          ) : (
            <>
              <MonthCompareChart months={compareMonths} values={compareMonths.map((mk) => countMonthMetric(wsData, mk, compareMetric))} />
              <div style={styles.compareSummaryText}>
                {compareMetric === "__all__" ? "Total kartu" : `Jenis kartu “${compareMetric}”`} per bulan:{" "}
                {compareMonths.map((mk) => `${monthKeyLabel(mk)} (${countMonthMetric(wsData, mk, compareMetric)})`).join(", ")}.
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}


const WEEKDAY_LABELS_ID = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

// Kalender Annual Plan: satu bulan besar per layar, dengan pemilih bulan dan
// tahun sehingga rencana bisa dibuat untuk tahun-tahun mendatang. Klik
// tanggal untuk menambah kartu — bentuknya sama seperti menambah kartu di
// papan (jenis, jumlah, tim terlibat, durasi, kolom tujuan), dan otomatis
// tersinkron ke papan yang dipilih pada bulan sesuai tanggalnya.
function CalendarView({ wsData, currentUsername, members, isAdmin, cardTypes, onAddCardType, onRenameCardType, onDeleteCardType, onAddNote, onDeleteNote, onToggleNote, onRequestConfirm }) {
  const boardOrder = wsData.boardOrder || [];
  const [viewMode, setViewMode] = useState("month"); // "month" | "annual"
  const [viewMonth, setViewMonth] = useState(() => currentMonthKey());
  const [annualYear, setAnnualYear] = useState(() => new Date().getFullYear());
  const [selectedDate, setSelectedDate] = useState(() => toDateInputValue(Date.now()));
  const [dialogOpen, setDialogOpen] = useState(false); // dipakai khusus mode Rencana Tahunan
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [rangePreviewActive, setRangePreviewActive] = useState(false);
  const [selectedBoardId, setSelectedBoardId] = useState(boardOrder[0] || "");
  const [draft, setDraft] = useState({ text: "", cardType: "", qty: 1, colId: "", involvedMembers: [], amount: "", unit: "hari", rab: "" });

  useEffect(() => {
    if ((!selectedBoardId || !wsData.boards[selectedBoardId]) && boardOrder.length) setSelectedBoardId(boardOrder[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardOrder.join(",")]);

  const { year, monthIndex0 } = parseMonthKey(viewMonth);
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const firstWeekdayMon0 = (new Date(year, monthIndex0, 1).getDay() + 6) % 7; // Senin = 0
  const nowYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 8 }, (_, i) => nowYear - 1 + i); // tahun lalu s/d 6 tahun ke depan

  const dateStrFor = (d) => `${year}-${String(monthIndex0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const notesByDate = wsData.calendarNotes || {};

  const cells = [];
  for (let i = 0; i < firstWeekdayMon0; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const selectedNotes = notesByDate[selectedDate] || [];
  const todayStr = toDateInputValue(Date.now());

  // Kolom tujuan mengikuti bulan dari tanggal yang dipilih (bukan bulan yang
  // sedang dilihat) — inilah bulan tempat kartu akan benar-benar dibuat.
  const selectedMonthKey = monthKeyFromTimestamp(dateInputToTimestamp(selectedDate));
  const selectedBoard = selectedBoardId ? wsData.boards[selectedBoardId] : null;
  const formMonthBoard = selectedBoard ? getMonthBoard(selectedBoard, selectedMonthKey) : null;
  const formColumns = formMonthBoard ? formMonthBoard.columns : [];
  const formColumnIds = formColumns.map((c) => c.id).join(",");

  useEffect(() => {
    setDraft((d) => {
      if (formColumns.some((c) => c.id === d.colId)) return d;
      return { ...d, colId: formColumns[0] ? formColumns[0].id : "" };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBoardId, selectedMonthKey, formColumnIds]);

  const resolveNote = (note) => {
    const board = wsData.boards[note.boardId];
    if (!board) return null;
    const loc = findCardLocation(board, note.monthKey, note.cardId);
    return loc ? { board, colId: loc.colId, card: loc.card } : null;
  };

  const toggleDraftMember = (name) => {
    setDraft((d) => {
      const has = d.involvedMembers.includes(name);
      return { ...d, involvedMembers: has ? d.involvedMembers.filter((m) => m !== name) : [...d.involvedMembers, name] };
    });
  };

  const submitCard = () => {
    if (!selectedBoardId || !draft.colId) return;
    if (!draft.text.trim() && !draft.cardType) return;
    const duration = draft.amount ? { amount: Number(draft.amount), unit: draft.unit } : { amount: 1, unit: "hari" };
    const involvedMembers = draft.involvedMembers.length > 0 ? draft.involvedMembers : currentUsername ? [currentUsername] : [];
    onAddNote(selectedDate, selectedBoardId, draft.colId, draft.text, draft.cardType, duration, involvedMembers, draft.qty, draft.rab);
    setDraft((d) => ({ ...d, text: "", cardType: "", qty: 1, involvedMembers: [], amount: "", unit: "hari", rab: "" }));
  };

  // Ekspor Annual Plan Terpadu: kumpulkan semua kartu kalender dalam rentang
  // tanggal yang dipilih dan susun sebagai laporan (format mengikuti contoh
  // Annual Plan Terpadu sekolah: ANNUAL PLAN TERPADU, RENCANA ANGGARAN
  // DETAIL, REKAP BULANAN, CATATAN). Tersedia dalam tiga format unduhan:
  // Spreadsheet (.xlsx, lengkap/kerja), Word (.docx) dan PDF (siap
  // dipresentasikan). Dipakai bersama oleh tombol-tombol Download dan
  // tombol Preview (lihat dulu sebelum diunduh, lewat annualSummaryList/monthSummaryList).
  const formatRupiahSpaced = (n) => `Rp ${Number(n || 0).toLocaleString("id-ID")}`;

  // Kumpulkan & urutkan semua kartu kalender dalam rentang [start, end],
  // lengkap dengan field yang relevan untuk laporan Annual Plan Terpadu.
  const computeAnnualPlanRows = (start, end) => {
    const rows = [];
    Object.keys(wsData.calendarNotes || {})
      .filter((dateStr) => dateStr >= start && dateStr <= end)
      .sort()
      .forEach((dateStr) => {
        const [y, m, d] = dateStr.split("-").map(Number);
        (wsData.calendarNotes[dateStr] || []).forEach((note) => {
          const board = wsData.boards[note.boardId];
          if (!board) return;
          const loc = findCardLocation(board, note.monthKey, note.cardId);
          if (!loc) return;
          const card = loc.card;
          const qty = Number(card.qty) || 0;
          const rab = Number(card.rab) || 0;
          rows.push({
            dateStr,
            y,
            m,
            d,
            monthLabel: MONTH_NAMES_ID[m - 1],
            tanggal: `${d} ${MONTH_NAMES_ID[m - 1]} ${y}`,
            boardName: board.name,
            uraian: card.text,
            cardType: card.cardType || "",
            qty,
            rab,
            hargaSatuan: qty > 0 && rab > 0 ? Math.round(rab / qty) : 0,
            involvedMembers: card.involvedMembers || [],
          });
        });
      });
    return rows;
  };

  const normalizedRange = () => {
    if (!rangeStart || !rangeEnd) return null;
    const start = rangeStart <= rangeEnd ? rangeStart : rangeEnd;
    const end = rangeStart <= rangeEnd ? rangeEnd : rangeStart;
    return { start, end };
  };

  // Kalau tanggal rentang dikosongkan sementara preview aktif, matikan
  // preview-nya juga — jangan biarkan mode preview "menggantung" tanpa rentang.
  useEffect(() => {
    if ((!rangeStart || !rangeEnd) && rangePreviewActive) setRangePreviewActive(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStart, rangeEnd]);

  const previewRange = rangePreviewActive ? normalizedRange() : null;

  const sheetWithTitle = (ncols, title, subtitle, headerRow, dataRows) => {
    const aoa = [[title], [subtitle], [], headerRow, ...dataRows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: ncols - 1 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: ncols - 1 } },
    ];
    return ws;
  };

  const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Satu sumber data dipakai oleh ketiga format ekspor (Spreadsheet, Word,
  // PDF) supaya isinya selalu konsisten satu sama lain.
  const buildAnnualPlanReportData = (start, end) => {
    const rows = computeAnnualPlanRows(start, end);
    const periodeLabel = `Periode ${rows.length ? rows[0].tanggal : start} s.d. ${rows.length ? rows[rows.length - 1].tanggal : end}`;
    const budgeted = rows.filter((r) => r.rab > 0);

    const monthGroups = [];
    const monthIndex = new Map();
    rows.forEach((r) => {
      const key = `${r.y}-${r.m}`;
      if (!monthIndex.has(key)) {
        monthIndex.set(key, monthGroups.length);
        monthGroups.push({ key, y: r.y, m: r.m, label: r.monthLabel.toUpperCase(), count: 0, terpetakan: 0, rabBulanan: 0 });
      }
      const g = monthGroups[monthIndex.get(key)];
      g.count += 1;
      g.terpetakan += r.rab;
      g.rabBulanan += r.rab;
    });
    const multiYear = new Set(monthGroups.map((g) => g.y)).size > 1;

    const totalKegiatan = monthGroups.reduce((s, g) => s + g.count, 0);
    const totalTerpetakan = monthGroups.reduce((s, g) => s + g.terpetakan, 0);
    const totalRabBulanan = monthGroups.reduce((s, g) => s + g.rabBulanan, 0);
    const totalRab = budgeted.reduce((s, r) => s + r.rab, 0);

    return { start, end, periodeLabel, rows, budgeted, monthGroups, multiYear, totals: { totalKegiatan, totalTerpetakan, totalRabBulanan, totalRab } };
  };

  const exportRabRange = () => {
    const range = normalizedRange();
    if (!range) return;
    const { start, end } = range;
    const data = buildAnnualPlanReportData(start, end);
    const { rows, budgeted, monthGroups, multiYear, periodeLabel, totals } = data;
    const wb = XLSX.utils.book_new();

    // Sheet 2 dulu (RENCANA ANGGARAN DETAIL) agar nomor barisnya bisa
    // dirujuk balik oleh kolom "Kode Anggaran" di sheet 1.
    const detailHeaderRow = ["No RAB", "Program/Kegiatan", "Waktu", "Volume", "Satuan", "Harga Satuan", "Jumlah", "Yayasan", "Pemerintah", "Lain-lain", "Catatan"];
    const DETAIL_HEADER_ROWS = 4; // judul, subjudul, baris kosong, header
    const detailExcelRowByIndex = budgeted.map((_, i) => DETAIL_HEADER_ROWS + i + 1);
    const detailRows = budgeted.map((r, i) => [i + 1, r.uraian, r.monthLabel, r.qty || "", "", r.hargaSatuan || "", r.rab, "", "", "", ""]);

    // Sheet 1: ANNUAL PLAN TERPADU
    const planHeaderRow = [
      "No",
      "Bulan",
      "Tanggal/Periode",
      "Sumber Rencana",
      "Kegiatan",
      "Kegiatan/Referensi Kaldik",
      "Status Sinkronisasi",
      "Sumber Dana",
      "Volume",
      "Satuan",
      "Harga Satuan",
      "Jumlah Anggaran",
      "Penanggung Jawab",
      "Keterangan",
      "Kode Anggaran",
    ];
    let budgetedSeen = 0;
    const planRows = rows.map((r, idx) => {
      let kodeAnggaran = "";
      if (r.rab > 0) {
        kodeAnggaran = `RAB!${detailExcelRowByIndex[budgetedSeen]}`;
        budgetedSeen += 1;
      }
      return [
        idx + 1,
        r.monthLabel.toUpperCase(),
        r.tanggal,
        "Annual Plan",
        r.uraian,
        r.cardType || r.uraian,
        "Program Annual Plan",
        "",
        r.qty || "",
        "",
        r.hargaSatuan || "",
        r.rab || "",
        r.involvedMembers.join(", "),
        r.boardName,
        kodeAnggaran,
      ];
    });

    // Sheet 3: REKAP BULANAN — kelompokkan per bulan (dan tahun bila
    // rentangnya melewati lebih dari satu tahun kalender).
    const rekapHeaderRow = ["Bulan", "Hari Efektif", "Pekan Efektif", "Jumlah Kegiatan", "Anggaran Terpetakan", "Anggaran RAB Bulanan", "Selisih / Belum Terpetakan", "Catatan"];
    const rekapRows = monthGroups.map((g) => [
      multiYear ? `${g.label} ${g.y}` : g.label,
      "",
      "",
      g.count,
      g.terpetakan || "",
      g.rabBulanan || "",
      "",
      "",
    ]);
    rekapRows.push(["TOTAL", "", "", totals.totalKegiatan, totals.totalTerpetakan || "", totals.totalRabBulanan || "", "", ""]);

    const planWs = sheetWithTitle(15, "ANNUAL PLAN TERPADU", periodeLabel, planHeaderRow, planRows.length ? planRows : [["", "", "", "", "(tidak ada kegiatan pada rentang ini)", "", "", "", "", "", "", "", "", "", ""]]);
    planWs["!cols"] = [{ wch: 4 }, { wch: 10 }, { wch: 16 }, { wch: 12 }, { wch: 32 }, { wch: 28 }, { wch: 20 }, { wch: 12 }, { wch: 8 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 16 }, { wch: 12 } ];
    XLSX.utils.book_append_sheet(wb, planWs, "ANNUAL PLAN TERPADU");

    const detailWs = sheetWithTitle(
      11,
      "RENCANA ANGGARAN BIAYA",
      "Diolah dari kartu-kartu Rencana Tahunan Ruang Portal yang memiliki nilai RAB",
      detailHeaderRow,
      detailRows.length ? detailRows : [["", "(tidak ada kegiatan berbiaya pada rentang ini)", "", "", "", "", "", "", "", "", ""]]
    );
    detailWs["!cols"] = [{ wch: 8 }, { wch: 32 }, { wch: 14 }, { wch: 8 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, detailWs, "RENCANA ANGGARAN DETAIL");

    const rekapWs = sheetWithTitle(8, "REKAP ANNUAL PLAN DAN ANGGARAN PER BULAN", periodeLabel, rekapHeaderRow, rekapRows);
    rekapWs["!cols"] = [{ wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, rekapWs, "REKAP BULANAN");

    const catatanWs = XLSX.utils.aoa_to_sheet([
      ["CATATAN PENYUSUNAN"],
      [],
      [`1. Laporan Annual Plan Terpadu ini dibuat otomatis dari kartu-kartu pada Rencana Tahunan (kalender) Ruang Portal untuk ${periodeLabel}.`],
      ["2. Kolom Jumlah Anggaran diambil dari nilai RAB yang diisi pada kartu; jika kartu tidak memiliki RAB, kolom dibiarkan kosong."],
      ["3. Kolom Volume diambil dari Qty kartu; Harga Satuan dihitung sebagai RAB ÷ Qty apabila keduanya tersedia."],
      ["4. Kode Anggaran merujuk ke nomor baris terkait pada sheet RENCANA ANGGARAN DETAIL (format RAB!<baris>)."],
      ["5. Sheet REKAP BULANAN merekap jumlah kegiatan dan total anggaran per bulan dari data yang sama pada sheet ANNUAL PLAN TERPADU."],
    ]);
    catatanWs["!cols"] = [{ wch: 100 }];
    XLSX.utils.book_append_sheet(wb, catatanWs, "CATATAN");

    XLSX.writeFile(wb, `annual-plan-terpadu-${start}_sd_${end}.xlsx`);
  };

  // Ekspor Word (.docx) — ringkas & rapi, siap dipresentasikan: tanpa
  // kolom-kolom administratif (Sumber Rencana/Status Sinkronisasi/Kode
  // Anggaran dll.) yang hanya relevan untuk kerja internal di spreadsheet.
  const exportAnnualPlanWord = async () => {
    const range = normalizedRange();
    if (!range) return;
    const { start, end } = range;
    const data = buildAnnualPlanReportData(start, end);
    const { rows, monthGroups, multiYear, periodeLabel, totals } = data;

    const HEADER_FILL = "3B82F6";
    const cellText = (text, opts = {}) =>
      new Paragraph({ alignment: opts.align || AlignmentType.LEFT, children: [new TextRun({ text: String(text ?? ""), bold: !!opts.bold, color: opts.color, size: opts.size || 18 })] });
    const headCell = (text, width) =>
      new TableCell({
        width: { size: width, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: HEADER_FILL },
        verticalAlign: VerticalAlign.CENTER,
        children: [cellText(text, { bold: true, color: "FFFFFF", size: 18 })],
      });
    const bodyCell = (text, width, align) => new TableCell({ width: { size: width, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [cellText(text, { align })] });

    const kegiatanTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          tableHeader: true,
          children: [headCell("No", 5), headCell("Tanggal", 14), headCell("Kegiatan", 34), headCell("Penanggung Jawab", 20), headCell("Volume", 9), headCell("Jumlah Anggaran", 18)],
        }),
        ...(rows.length
          ? rows.map(
              (r, idx) =>
                new TableRow({
                  children: [
                    bodyCell(idx + 1, 5, AlignmentType.CENTER),
                    bodyCell(r.tanggal, 14),
                    bodyCell(r.uraian, 34),
                    bodyCell(r.involvedMembers.join(", ") || "-", 20),
                    bodyCell(r.qty ? `${r.qty}${r.cardType ? ` ${r.cardType}` : ""}` : "-", 9, AlignmentType.CENTER),
                    bodyCell(r.rab ? formatRupiahSpaced(r.rab) : "-", 18, AlignmentType.RIGHT),
                  ],
                })
            )
          : [new TableRow({ children: [new TableCell({ columnSpan: 6, children: [cellText("Tidak ada kegiatan pada rentang ini.", { align: AlignmentType.CENTER })] })] })]),
      ],
    });

    const rekapTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: [headCell("Bulan", 28), headCell("Jumlah Kegiatan", 24), headCell("Total Anggaran", 48)] }),
        ...monthGroups.map(
          (g) =>
            new TableRow({
              children: [
                bodyCell(multiYear ? `${g.label} ${g.y}` : g.label, 28),
                bodyCell(g.count, 24, AlignmentType.CENTER),
                bodyCell(formatRupiahSpaced(g.terpetakan), 48, AlignmentType.RIGHT),
              ],
            })
        ),
        new TableRow({
          children: [
            new TableCell({ width: { size: 28, type: WidthType.PERCENTAGE }, children: [cellText("TOTAL", { bold: true })] }),
            new TableCell({ width: { size: 24, type: WidthType.PERCENTAGE }, children: [cellText(totals.totalKegiatan, { bold: true, align: AlignmentType.CENTER })] }),
            new TableCell({ width: { size: 48, type: WidthType.PERCENTAGE }, children: [cellText(formatRupiahSpaced(totals.totalTerpetakan), { bold: true, align: AlignmentType.RIGHT })] }),
          ],
        }),
      ],
    });

    const doc = new Document({
      sections: [
        {
          properties: {},
          children: [
            new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: [new TextRun({ text: "ANNUAL PLAN TERPADU", bold: true })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: periodeLabel, color: "555555" })] }),
            new Paragraph({ text: "" }),
            new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("Ringkasan Bulanan")] }),
            rekapTable,
            new Paragraph({ text: "" }),
            new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("Rincian Kegiatan")] }),
            kegiatanTable,
            new Paragraph({ text: "" }),
            new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("Catatan")] }),
            new Paragraph({ children: [new TextRun("Laporan ini dibuat otomatis dari kartu-kartu pada Rencana Tahunan Ruang Portal. Jumlah Anggaran diambil dari nilai RAB kartu; kartu tanpa RAB ditampilkan tanpa nominal.")] }),
          ],
        },
      ],
    });

    const blob = await Packer.toBlob(doc);
    downloadBlob(blob, `annual-plan-terpadu-${start}_sd_${end}.docx`);
  };

  // Ekspor PDF — tata letak landscape, siap dipresentasikan langsung tanpa
  // perlu dibuka di Excel/Word dulu.
  const exportAnnualPlanPdf = () => {
    const range = normalizedRange();
    if (!range) return;
    const { start, end } = range;
    const data = buildAnnualPlanReportData(start, end);
    const { rows, monthGroups, multiYear, periodeLabel, totals } = data;

    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text("ANNUAL PLAN TERPADU", pageWidth / 2, 42, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(90, 90, 90);
    doc.text(periodeLabel, pageWidth / 2, 60, { align: "center" });
    doc.setTextColor(20, 20, 20);

    doc.setFontSize(13);
    doc.setFont("helvetica", "bold");
    doc.text("Ringkasan Bulanan", 36, 84);

    autoTable(doc, {
      startY: 92,
      margin: { left: 36, right: 36 },
      head: [["Bulan", "Jumlah Kegiatan", "Total Anggaran"]],
      body: [
        ...monthGroups.map((g) => [multiYear ? `${g.label} ${g.y}` : g.label, String(g.count), formatRupiahSpaced(g.terpetakan)]),
        ["TOTAL", String(totals.totalKegiatan), formatRupiahSpaced(totals.totalTerpetakan)],
      ],
      headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: "bold" },
      styles: { fontSize: 9, cellPadding: 5 },
      columnStyles: { 1: { halign: "center" }, 2: { halign: "right" } },
    });

    const afterRekapY = doc.lastAutoTable.finalY + 24;
    doc.setFontSize(13);
    doc.setFont("helvetica", "bold");
    doc.text("Rincian Kegiatan", 36, afterRekapY);

    autoTable(doc, {
      startY: afterRekapY + 8,
      margin: { left: 36, right: 36 },
      head: [["No", "Tanggal", "Kegiatan", "Penanggung Jawab", "Volume", "Jumlah Anggaran"]],
      body: rows.length
        ? rows.map((r, idx) => [
            String(idx + 1),
            r.tanggal,
            r.uraian,
            r.involvedMembers.join(", ") || "-",
            r.qty ? `${r.qty}${r.cardType ? ` ${r.cardType}` : ""}` : "-",
            r.rab ? formatRupiahSpaced(r.rab) : "-",
          ])
        : [["", "", "Tidak ada kegiatan pada rentang ini.", "", "", ""]],
      headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: "bold" },
      styles: { fontSize: 9, cellPadding: 5 },
      columnStyles: { 0: { halign: "center", cellWidth: 28 }, 4: { halign: "center" }, 5: { halign: "right" } },
      didDrawPage: (d) => {
        doc.setFontSize(8);
        doc.setTextColor(140, 140, 140);
        doc.text(`Ruang Portal — Annual Plan Terpadu — ${periodeLabel}`, 36, doc.internal.pageSize.getHeight() - 16);
        doc.setTextColor(20, 20, 20);
      },
    });

    doc.save(`annual-plan-terpadu-${start}_sd_${end}.pdf`);
  };

  const dateStrForYM = (y, m0, d) => `${y}-${String(m0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const annualMonths = Array.from({ length: 12 }, (_, m0) => {
    const daysInMonth = new Date(annualYear, m0 + 1, 0).getDate();
    const firstWeekdayMon0 = (new Date(annualYear, m0, 1).getDay() + 6) % 7;
    const mCells = [];
    for (let i = 0; i < firstWeekdayMon0; i++) mCells.push(null);
    for (let d = 1; d <= daysInMonth; d++) mCells.push(d);
    return { m0, cells: mCells };
  });

  // Daftar ringkas di samping kalender — hanya kegiatan yang dibuat lewat
  // kalender Rencana Tahunan (dari calendarNotes), bukan kartu papan biasa.
  // Saat mode preview rentang tanggal aktif, daftar ini otomatis difilter
  // ke rentang tersebut saja (live, ikut berubah selagi rentang diubah).
  const annualSummaryList = Object.keys(wsData.calendarNotes || {})
    .filter((dateStr) => dateStr.startsWith(`${annualYear}-`))
    .filter((dateStr) => !previewRange || (dateStr >= previewRange.start && dateStr <= previewRange.end))
    .sort()
    .flatMap((dateStr) => {
      const [y, m, d] = dateStr.split("-").map(Number);
      return (wsData.calendarNotes[dateStr] || [])
        .map((note) => {
          const board = wsData.boards[note.boardId];
          if (!board) return null;
          const loc = findCardLocation(board, note.monthKey, note.cardId);
          if (!loc) return null;
          return { key: note.id, day: d, month: MONTH_NAMES_ID[m - 1], year: y, name: loc.card.text, rab: Number(loc.card.rab) || 0, dateStr };
        })
        .filter(Boolean);
    });

  const annualTotalRab = annualSummaryList.reduce((sum, item) => sum + item.rab, 0);
  const formatRupiah = (n) => `Rp${Number(n || 0).toLocaleString("id-ID")}`;

  // Ringkasan uraian kegiatan untuk mode Bulanan — sama seperti daftar di
  // Rencana Tahunan, tapi difilter ke bulan yang sedang dilihat (viewMonth)
  // saja, bukan satu tahun penuh.
  const monthSummaryList = Object.keys(wsData.calendarNotes || {})
    .filter((dateStr) => dateStr.startsWith(`${viewMonth}-`))
    .sort()
    .flatMap((dateStr) => {
      const [y, m, d] = dateStr.split("-").map(Number);
      return (wsData.calendarNotes[dateStr] || [])
        .map((note) => {
          const board = wsData.boards[note.boardId];
          if (!board) return null;
          const loc = findCardLocation(board, note.monthKey, note.cardId);
          if (!loc) return null;
          return { key: note.id, day: d, month: MONTH_NAMES_ID[m - 1], year: y, name: loc.card.text, rab: Number(loc.card.rab) || 0, dateStr };
        })
        .filter(Boolean);
    });

  const monthTotalRab = monthSummaryList.reduce((sum, item) => sum + item.rab, 0);

  // Isi dialog/panel "generator kartu" — dipakai baik inline (mode Bulanan)
  // maupun di dalam kotak dialog (mode Rencana Tahunan) untuk tanggal yang dipilih.
  const panelContent = (
    <>
      {viewMode === "month" && <div style={styles.calendarPanelTitle}>{formatCreatedDate(dateInputToTimestamp(selectedDate))}</div>}

      {selectedNotes.length === 0 ? (
        <div style={styles.insightEmpty}>Belum ada kartu pada tanggal ini.</div>
      ) : (
        <div style={styles.calendarNoteList}>
          {selectedNotes.map((note) => {
            const resolved = resolveNote(note);
            if (!resolved) return null;
            return (
              <div key={note.id} style={styles.calendarNoteItem}>
                <label style={styles.checkLabel}>
                  <input type="checkbox" checked={!!resolved.card.checked} onChange={() => onToggleNote(note)} style={styles.checkbox} />
                  <span style={{ ...styles.cardText, ...(resolved.card.checked ? styles.cardTextDone : {}) }}>{resolved.card.text}</span>
                </label>
                <div style={styles.calendarNoteMeta}>
                  {resolved.board.name}
                  {resolved.card.cardType ? ` · ${resolved.card.cardType}` : ""}
                  {resolved.card.rab ? ` · Rp${Number(resolved.card.rab).toLocaleString("id-ID")}` : ""}
                </div>
                <button style={styles.cardDelete} onClick={() => onRequestConfirm("Hapus kartu ini?", () => onDeleteNote(selectedDate, note))} title="Hapus kartu" aria-label="Hapus kartu">
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {boardOrder.length === 0 ? (
        <div style={styles.insightSubtitleSmall}>Buat papan terlebih dulu untuk bisa menambahkan kartu dari kalender.</div>
      ) : (
        <div style={styles.calendarAddRow}>
          <div style={styles.calendarAddSelectRow}>
            <select style={styles.insightTypeSelect} value={selectedBoardId} onChange={(e) => setSelectedBoardId(e.target.value)}>
              {boardOrder.map((bid) => (
                <option key={bid} value={bid}>
                  {wsData.boards[bid]?.name}
                </option>
              ))}
            </select>
            <select style={styles.insightTypeSelect} value={draft.colId} onChange={(e) => setDraft((d) => ({ ...d, colId: e.target.value }))}>
              {formColumns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <input
            style={styles.addCardInput}
            placeholder="Tulis kartu baru…"
            value={draft.text}
            onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
            onKeyDown={(e) => e.key === "Enter" && submitCard()}
          />

          <TypeSelect
            value={draft.cardType}
            options={cardTypes}
            qty={draft.qty}
            onChange={(v) => setDraft((d) => ({ ...d, cardType: v }))}
            onQtyChange={(v) => setDraft((d) => ({ ...d, qty: v === "" ? "" : Number(v) }))}
            onAddOption={onAddCardType}
            onRenameOption={onRenameCardType}
            onDeleteOption={onDeleteCardType}
            onRequestConfirm={onRequestConfirm}
          />

          {isAdmin ? (
            <div>
              <div style={styles.involvedLabel}>Tim terlibat</div>
              <div style={styles.chipRow}>
                {members.map((m) => {
                  const active = draft.involvedMembers.includes(m);
                  return (
                    <button key={m} style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }} onClick={() => toggleDraftMember(m)}>
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={styles.assigneeReadonlyHint}>Kamu otomatis tercatat sebagai tim terlibat karena membuat kartu ini. Admin bisa menambah anggota lain.</div>
          )}

          <div className="rw-duration-row" style={styles.durationRow}>
            <input style={styles.durationInput} type="number" min="1" placeholder="1" value={draft.amount} onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))} />
            <select style={styles.durationSelect} value={draft.unit} onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))}>
              <option value="menit">Menit</option>
              <option value="jam">Jam</option>
              <option value="hari">Hari</option>
            </select>
            <span style={styles.durationHint}>kosongkan = 1 hari</span>
          </div>

          <div style={styles.rabInputRow}>
            <span style={styles.durationHint}>Estimasi RAB (Rp)</span>
            <input
              type="number"
              min="0"
              style={styles.durationInput}
              placeholder="0"
              value={draft.rab}
              onChange={(e) => setDraft((d) => ({ ...d, rab: e.target.value }))}
            />
          </div>

          <button style={{ ...styles.submitCardBtn, alignSelf: "flex-end" }} onClick={submitCard} title="Tambahkan kartu" aria-label="Tambahkan kartu">
            <Plus size={16} />
          </button>
        </div>
      )}
    </>
  );

  return (
    <div style={{ ...styles.calendarWrap, ...(viewMode === "annual" ? styles.calendarWrapAnnual : styles.calendarWrapMonth) }}>
      <h2 style={styles.insightTitle}>Kalender</h2>
      <div style={styles.insightSubtitle}>
        {viewMode === "month"
          ? "Pilih bulan dan tahun, lalu klik tanggal untuk menambahkan kartu lengkap dengan estimasi RAB. Uraian kegiatan dan total RAB bulan ini tampil di samping kalender."
          : "Rencana tahunan — lihat 12 bulan sekaligus, klik tanggal mana pun untuk membuat kartu, lalu ekspor rentang tanggal tertentu sebagai rincian RAB."}
      </div>

      <div style={styles.calendarModeToggle}>
        <button style={{ ...styles.calendarModeBtn, ...(viewMode === "month" ? styles.calendarModeBtnActive : {}) }} onClick={() => setViewMode("month")}>
          Bulanan
        </button>
        <button style={{ ...styles.calendarModeBtn, ...(viewMode === "annual" ? styles.calendarModeBtnActive : {}) }} onClick={() => setViewMode("annual")}>
          Rencana Tahunan
        </button>
      </div>

      {viewMode === "month" ? (
        <>
          <div style={styles.calendarNavRow}>
            <button style={styles.monthNavBtn} onClick={() => setViewMonth((m) => shiftMonthKey(m, -1))} title="Bulan sebelumnya" aria-label="Bulan sebelumnya">
              ‹
            </button>
            <select style={styles.insightTypeSelect} value={monthIndex0} onChange={(e) => setViewMonth(monthKeyOf(year, Number(e.target.value)))}>
              {MONTH_NAMES_ID.map((label, idx) => (
                <option key={idx} value={idx}>
                  {label}
                </option>
              ))}
            </select>
            <select style={styles.insightTypeSelect} value={year} onChange={(e) => setViewMonth(monthKeyOf(Number(e.target.value), monthIndex0))}>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button style={styles.monthNavBtn} onClick={() => setViewMonth((m) => shiftMonthKey(m, 1))} title="Bulan berikutnya" aria-label="Bulan berikutnya">
              ›
            </button>
          </div>

          <div className="rw-annual-layout" style={styles.annualLayoutRow}>
            <div style={styles.monthMainCol}>
              <div style={styles.calendarGrid}>
                {WEEKDAY_LABELS_ID.map((w, wi) => (
                  <div key={w} style={{ ...styles.calendarWeekdayCell, ...(wi >= 5 ? styles.calendarWeekdayCellWeekend : {}) }}>
                    {w}
                  </div>
                ))}
                {cells.map((d, i) => {
                  if (d === null) return <div key={`blank${i}`} style={styles.calendarEmptyCell} />;
                  const dateStr = dateStrFor(d);
                  const notes = notesByDate[dateStr] || [];
                  const isSelected = dateStr === selectedDate;
                  const isToday = dateStr === todayStr;
                  const isWeekend = i % 7 === 5 || i % 7 === 6;
                  return (
                    <div
                      key={dateStr}
                      className="rw-calendar-day"
                      style={{
                        ...styles.calendarDayCell,
                        ...(isWeekend ? styles.calendarDayCellWeekend : {}),
                        ...(isToday ? styles.calendarDayCellToday : {}),
                        ...(isSelected ? styles.calendarDayCellSelected : {}),
                      }}
                      onClick={() => setSelectedDate(dateStr)}
                    >
                      <span style={styles.calendarDayNum}>{d}</span>
                      {notes.length > 0 && <span style={styles.calendarDayBadge}>{notes.length}</span>}
                    </div>
                  );
                })}
              </div>

              <div style={styles.calendarPanel}>{panelContent}</div>
            </div>

            <div className="rw-annual-summary" style={styles.annualSummaryCol}>
              <div style={styles.annualSummaryPanel}>
                <div style={styles.annualSummaryHeader}>URAIAN KEGIATAN — {monthKeyLabel(viewMonth).toUpperCase()}</div>
                {monthSummaryList.length === 0 ? (
                  <div style={{ ...styles.insightEmpty, padding: "14px" }}>Belum ada kegiatan pada bulan ini.</div>
                ) : (
                  <div style={styles.annualSummaryTable}>
                    <div style={styles.annualSummaryHeadRow}>
                      <span style={styles.annualSummaryColNo}>No.</span>
                      <span style={styles.annualSummaryColDate}>Tanggal</span>
                      <span style={styles.annualSummaryColName}>Uraian Kegiatan</span>
                      <span style={styles.annualSummaryColRab}>RAB</span>
                    </div>
                    <div style={styles.annualSummaryList}>
                      {monthSummaryList.map((item, idx) => (
                        <div
                          key={item.key}
                          style={{ ...styles.annualSummaryRow, ...(item.dateStr === selectedDate ? styles.annualSummaryItemActive : {}) }}
                          onClick={() => setSelectedDate(item.dateStr)}
                        >
                          <span style={styles.annualSummaryColNo}>{idx + 1}</span>
                          <span style={styles.annualSummaryColDate}>
                            {item.day} {item.month}
                          </span>
                          <span style={styles.annualSummaryColName}>{item.name}</span>
                          <span style={styles.annualSummaryColRab}>{item.rab ? formatRupiah(item.rab) : "—"}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div style={styles.annualTotalTab}>
                <span style={styles.annualTotalLabel}>Total RAB Bulan Ini</span>
                <span style={styles.annualTotalValue}>{formatRupiah(monthTotalRab)}</span>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <div style={styles.calendarNavRow}>
            <button style={styles.monthNavBtn} onClick={() => setAnnualYear((y) => y - 1)} title="Tahun sebelumnya" aria-label="Tahun sebelumnya">
              ‹
            </button>
            <select style={styles.insightTypeSelect} value={annualYear} onChange={(e) => setAnnualYear(Number(e.target.value))}>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button style={styles.monthNavBtn} onClick={() => setAnnualYear((y) => y + 1)} title="Tahun berikutnya" aria-label="Tahun berikutnya">
              ›
            </button>
          </div>

          <div style={styles.rabExportPanel}>
            <div style={styles.involvedLabel}>Ekspor / preview Annual Plan Terpadu berdasarkan rentang tanggal</div>
            <div style={styles.rabRangeRow}>
              <input type="date" style={styles.startDateInput} value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} title="Dari tanggal" />
              <span style={styles.durationHint}>sampai</span>
              <input type="date" style={styles.startDateInput} value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} title="Sampai tanggal" />
              <button
                style={{
                  ...styles.previewRabBtn,
                  ...(rangePreviewActive ? styles.previewRabBtnActive : {}),
                  ...(!rangeStart || !rangeEnd ? styles.rabBtnDisabled : {}),
                }}
                onClick={() => setRangePreviewActive((v) => !v)}
                disabled={!rangeStart || !rangeEnd}
                title="Highlight rentang tanggal ini langsung di kalender"
                aria-label="Preview"
              >
                <Eye size={15} />
                {rangePreviewActive ? "Preview Aktif" : "Preview"}
              </button>
              <button
                style={{ ...styles.exportRabBtn, ...(!rangeStart || !rangeEnd ? styles.rabBtnDisabled : {}) }}
                onClick={exportRabRange}
                disabled={!rangeStart || !rangeEnd}
                title="Ekspor Annual Plan Terpadu ke spreadsheet"
                aria-label="Ekspor Annual Plan Terpadu ke spreadsheet"
              >
                <Download size={15} />
                Spreadsheet
              </button>
              <button
                style={{ ...styles.exportWordBtn, ...(!rangeStart || !rangeEnd ? styles.rabBtnDisabled : {}) }}
                onClick={exportAnnualPlanWord}
                disabled={!rangeStart || !rangeEnd}
                title="Ekspor Annual Plan Terpadu ke Word (siap dipresentasikan)"
                aria-label="Ekspor Annual Plan Terpadu ke Word"
              >
                <FileText size={15} />
                Word
              </button>
              <button
                style={{ ...styles.exportPdfBtn, ...(!rangeStart || !rangeEnd ? styles.rabBtnDisabled : {}) }}
                onClick={exportAnnualPlanPdf}
                disabled={!rangeStart || !rangeEnd}
                title="Ekspor Annual Plan Terpadu ke PDF (siap dipresentasikan)"
                aria-label="Ekspor Annual Plan Terpadu ke PDF"
              >
                <FileText size={15} />
                PDF
              </button>
            </div>
          </div>

          <div className="rw-annual-layout" style={styles.annualLayoutRow}>
            <div className="rw-annual-grid" style={styles.annualGrid}>
              {annualMonths.map(({ m0, cells: mCells }) => (
                <div key={m0} style={styles.annualMonthCard}>
                  <div style={styles.annualMonthTitle}>{MONTH_NAMES_ID[m0]}</div>
                  <div style={styles.annualMiniGrid}>
                    {WEEKDAY_LABELS_ID.map((w, wi) => (
                      <div key={w} style={{ ...styles.annualWeekdayCell, ...(wi >= 5 ? styles.calendarWeekdayCellWeekend : {}) }}>
                        {w[0]}
                      </div>
                    ))}
                    {mCells.map((d, i) => {
                      if (d === null) return <div key={`b${i}`} />;
                      const dateStr = dateStrForYM(annualYear, m0, d);
                      const notes = notesByDate[dateStr] || [];
                      const isToday = dateStr === todayStr;
                      const isWeekend = i % 7 === 5 || i % 7 === 6;
                      // Tanpa preview rentang tanggal aktif, kalender tampil
                      // normal apa adanya (tidak ada yang diredupkan). Begitu
                      // rentang dipilih DAN tombol Preview diaktifkan, baru
                      // tanggal di dalam rentang di-highlight dan sisanya
                      // diredupkan — live, ikut berubah selagi rentang diubah.
                      const inPreviewRange = previewRange && dateStr >= previewRange.start && dateStr <= previewRange.end;
                      return (
                        <div
                          key={dateStr}
                          className="rw-calendar-day"
                          style={{
                            ...styles.annualDayCell,
                            ...(isWeekend ? styles.annualDayCellWeekend : {}),
                            ...(isToday ? styles.calendarDayCellToday : {}),
                            ...(notes.length ? styles.annualDayCellHasNotes : {}),
                            ...(previewRange ? (inPreviewRange ? styles.annualDayCellSelected : styles.annualDayCellDim) : {}),
                          }}
                          onClick={() => {
                            setSelectedDate(dateStr);
                            setDialogOpen(true);
                          }}
                          title={notes.length ? `${notes.length} kartu` : "Tambah kartu"}
                        >
                          {d}
                          {notes.length > 0 && <span style={styles.annualDayBadge}>{notes.length}</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="rw-annual-summary" style={styles.annualSummaryCol}>
              <div style={styles.annualSummaryPanel}>
                <div style={styles.annualSummaryHeader}>
                  URAIAN KEGIATAN{previewRange ? ` — ${previewRange.start} S/D ${previewRange.end}` : ""}
                </div>
                {annualSummaryList.length === 0 ? (
                  <div style={{ ...styles.insightEmpty, padding: "14px" }}>
                    {previewRange ? "Tidak ada kegiatan pada rentang tanggal ini." : "Belum ada kegiatan yang ditambahkan lewat kalender ini."}
                  </div>
                ) : (
                  <div style={styles.annualSummaryTable}>
                    <div style={styles.annualSummaryHeadRow}>
                      <span style={styles.annualSummaryColNo}>No.</span>
                      <span style={styles.annualSummaryColDate}>Tanggal</span>
                      <span style={styles.annualSummaryColName}>Uraian Kegiatan</span>
                      <span style={styles.annualSummaryColRab}>RAB</span>
                    </div>
                    <div style={styles.annualSummaryList}>
                      {annualSummaryList.map((item, idx) => (
                        <div
                          key={item.key}
                          style={{ ...styles.annualSummaryRow, ...(item.dateStr === selectedDate ? styles.annualSummaryItemActive : {}) }}
                          onClick={() => {
                            setSelectedDate(item.dateStr);
                            setDialogOpen(true);
                          }}
                        >
                          <span style={styles.annualSummaryColNo}>{idx + 1}</span>
                          <span style={styles.annualSummaryColDate}>
                            {item.day} {item.month} {item.year}
                          </span>
                          <span style={styles.annualSummaryColName}>{item.name}</span>
                          <span style={styles.annualSummaryColRab}>{item.rab ? formatRupiah(item.rab) : "—"}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div style={{ ...styles.insightSubtitleSmall, padding: "6px 14px 8px", flexShrink: 0 }}>Rincian lengkap (jenis, tim, durasi) tersedia di file spreadsheet hasil ekspor.</div>
              </div>

              <div style={styles.annualTotalTab}>
                <span style={styles.annualTotalLabel}>{previewRange ? "Total RAB Rentang Ini" : "Total RAB"}</span>
                <span style={styles.annualTotalValue}>{formatRupiah(annualTotalRab)}</span>
              </div>
            </div>
          </div>

          {dialogOpen && (
            <div style={styles.modalBackdrop} onClick={() => setDialogOpen(false)}>
              <div style={{ ...styles.modalBox, maxWidth: 420, maxHeight: "85vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
                <div style={styles.calendarDialogHeadRow}>
                  <div style={styles.calendarPanelTitle}>{formatCreatedDate(dateInputToTimestamp(selectedDate))}</div>
                  <button style={styles.cardDelete} onClick={() => setDialogOpen(false)} title="Tutup" aria-label="Tutup">
                    <X size={16} />
                  </button>
                </div>
                {panelContent}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}



// ================= Moodboard & Mind Map =================

// Shared drag-to-reposition hook for freeform canvases (moodboard cards,
// mind-map nodes). Uses Pointer Events + setPointerCapture so the same code
// works for mouse, touch, and pen without any window-level listeners.
// Shared drag-to-reposition hook for freeform canvases (moodboard cards,
// mind-map nodes). Uses Pointer Events + setPointerCapture so the same code
// works for mouse, touch, and pen without any window-level listeners.
//
// On touch/pen, dragging only *arms* after a short press-and-hold — a quick
// tap or a finger swipe (to scroll the canvas, or to tap into the text
// field) is left alone and never turns into a drag. Mouse keeps the classic
// instant press-and-drag since there's no scroll/tap ambiguity to resolve.
const LONG_PRESS_MS = 350;
// Touchscreens (especially budget Android tablets) report noticeably
// jitterier coordinates than a mouse while a finger is held still, so the
// tolerance needs to be looser than a desktop pointer would need — too tight
// and the pending long-press gets cancelled by the finger's own tremor
// before it ever fires, which is what made touch-and-hold dragging feel
// broken on phones/tablets.
const LONG_PRESS_MOVE_TOLERANCE = 18;

function useDragPosition(x, y, onCommit) {
  const [pos, setPos] = useState({ x, y });
  const [isDragging, setIsDragging] = useState(false);
  const dragging = useRef(false);
  const start = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const pressTimer = useRef(null);
  const pendingEl = useRef(null);
  const pendingPointerId = useRef(null);
  const pendingStart = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!dragging.current) setPos({ x, y });
  }, [x, y]);

  const clearPressTimer = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const beginDrag = (el, pointerId, clientX, clientY, originPos) => {
    el.setPointerCapture?.(pointerId);
    dragging.current = true;
    setIsDragging(true);
    start.current = { x: clientX, y: clientY, ox: originPos.x, oy: originPos.y };
  };

  const onPointerDown = (e) => {
    if (e.target.closest && e.target.closest("[data-no-drag]")) return;
    const el = e.currentTarget;
    if (e.pointerType === "mouse") {
      beginDrag(el, e.pointerId, e.clientX, e.clientY, pos);
      return;
    }
    // Touch/pen: arm a long-press instead of dragging immediately, so a tap
    // or a scroll gesture that merely starts on top of the card still works.
    // Some mobile browsers (older Android WebViews, older iPad Safari) don't
    // fully honour `touch-action: none` while this decision is still
    // pending, and will start scrolling the canvas out from under the
    // finger before the long-press ever fires — preventDefault here as a
    // second line of defense so that can't happen.
    e.preventDefault();
    pendingEl.current = el;
    pendingPointerId.current = e.pointerId;
    const downX = e.clientX;
    const downY = e.clientY;
    pendingStart.current = { x: downX, y: downY };
    const originPos = pos;
    clearPressTimer();
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      beginDrag(pendingEl.current, pendingPointerId.current, downX, downY, originPos);
    }, LONG_PRESS_MS);
  };
  const onPointerMove = (e) => {
    if (dragging.current) {
      if (e.pointerType !== "mouse") e.preventDefault();
      const dx = e.clientX - start.current.x;
      const dy = e.clientY - start.current.y;
      setPos({ x: start.current.ox + dx, y: start.current.oy + dy });
      return;
    }
    // Still waiting on the long-press: any real movement means the person
    // meant to scroll or tap elsewhere, not drag — cancel the pending arm.
    if (pressTimer.current) {
      const dx = Math.abs(e.clientX - pendingStart.current.x);
      const dy = Math.abs(e.clientY - pendingStart.current.y);
      if (dx > LONG_PRESS_MOVE_TOLERANCE || dy > LONG_PRESS_MOVE_TOLERANCE) clearPressTimer();
      else if (e.pointerType !== "mouse") e.preventDefault();
    }
  };
  const endDrag = (finalPos) => {
    dragging.current = false;
    setIsDragging(false);
    onCommit(finalPos);
  };
  const onPointerUp = (e) => {
    clearPressTimer();
    if (!dragging.current) return;
    setPos((p) => {
      endDrag(p);
      return p;
    });
  };

  return { pos, isDragging, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

function MoodboardView({ board, onUpdateTitle, onAddItem, onUpdateItem, onDeleteItem, onBringFront }) {
  const items = board.items || {};
  const itemOrder = board.itemOrder || [];
  return (
    <div style={styles.moodWrap}>
      <input style={styles.noteTitle} value={board.title} onChange={(e) => onUpdateTitle(e.target.value)} placeholder="Judul moodboard" />
      <div style={styles.moodToolbar}>
        <button style={styles.moodAddBtn} onClick={onAddItem}>
          <Plus size={14} />
          Tambah Kartu
        </button>
        <span style={styles.moodHint}>Seret kartu untuk mengatur posisi · ketuk warna untuk mengganti</span>
      </div>
      <div style={styles.moodCanvas}>
        {itemOrder.map((iid, idx) => {
          const item = items[iid];
          if (!item) return null;
          return (
            <MoodItem
              key={iid}
              item={item}
              z={idx}
              onUpdate={(patch) => onUpdateItem(iid, patch)}
              onDelete={() => onDeleteItem(iid)}
              onFront={() => onBringFront(iid)}
            />
          );
        })}
        {itemOrder.length === 0 && <div style={styles.moodEmpty}>Belum ada kartu. Ketuk &quot;Tambah Kartu&quot; untuk mulai menyusun moodboard.</div>}
      </div>
    </div>
  );
}

function MoodItem({ item, z, onUpdate, onDelete, onFront }) {
  const { pos, isDragging, handlers } = useDragPosition(item.x, item.y, (p) => onUpdate({ x: p.x, y: p.y }));
  return (
    <div
      className="rw-mood-item"
      style={{
        ...styles.moodItem,
        left: pos.x,
        top: pos.y,
        background: item.color || MOOD_COLORS[0],
        zIndex: isDragging ? 999 : 10 + z,
        ...(isDragging ? styles.moodItemDragging : {}),
      }}
      onPointerDown={(e) => {
        onFront();
        handlers.onPointerDown(e);
      }}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerCancel}
    >
      <div style={styles.moodItemTop} data-no-drag>
        <div style={styles.moodColorRow}>
          {MOOD_COLORS.map((c) => (
            <button
              key={c}
              data-no-drag
              style={{ ...styles.moodColorDot, background: c, ...((item.color || MOOD_COLORS[0]) === c ? styles.moodColorDotActive : {}) }}
              onClick={() => onUpdate({ color: c })}
              aria-label="Pilih warna"
            />
          ))}
        </div>
        <button data-no-drag style={styles.moodItemDelete} onClick={onDelete} title="Hapus kartu" aria-label="Hapus kartu">
          <X size={12} />
        </button>
      </div>
      <textarea
        data-no-drag
        style={styles.moodItemText}
        value={item.text}
        placeholder="Tulis catatan atau tempel ide…"
        onChange={(e) => onUpdate({ text: e.target.value })}
        onPointerDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}

function MindMapView({ map, onUpdateTitle, onAddNode, onUpdateNode, onDeleteNode }) {
  const nodes = map.nodes || {};
  const [selectedId, setSelectedId] = useState(map.rootId);
  const nodeList = Object.values(nodes);
  const selected = nodes[selectedId] ? selectedId : map.rootId;

  const edges = nodeList
    .filter((n) => n.parentId && nodes[n.parentId])
    .map((n) => ({ id: n.id, from: nodes[n.parentId], to: n }));

  const minX = Math.min(0, ...nodeList.map((n) => n.x - 140)) - 40;
  const minY = Math.min(0, ...nodeList.map((n) => n.y - 60)) - 40;
  const maxX = Math.max(1200, ...nodeList.map((n) => n.x + 140)) + 40;
  const maxY = Math.max(800, ...nodeList.map((n) => n.y + 60)) + 40;
  const width = maxX - minX;
  const height = maxY - minY;

  return (
    <div style={styles.moodWrap}>
      <input style={styles.noteTitle} value={map.title} onChange={(e) => onUpdateTitle(e.target.value)} placeholder="Judul mind map" />
      <div style={styles.moodToolbar}>
        <button style={styles.moodAddBtn} onClick={() => onAddNode(selected)}>
          <Plus size={14} />
          Tambah Cabang
        </button>
        <span style={styles.moodHint}>Ketuk node untuk memilih, lalu tambah cabang · seret untuk mengatur posisi</span>
      </div>
      <div style={styles.mindCanvas}>
        <div style={{ position: "relative", width, height }}>
          <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}>
            {edges.map((e) => (
              <line
                key={e.id}
                x1={e.from.x - minX}
                y1={e.from.y - minY}
                x2={e.to.x - minX}
                y2={e.to.y - minY}
                stroke={e.to.color || MINDMAP_PALETTE[0]}
                strokeWidth={2.5}
                strokeLinecap="round"
                opacity={0.55}
              />
            ))}
          </svg>
          {nodeList.map((n) => (
            <MindNode
              key={n.id}
              node={n}
              minX={minX}
              minY={minY}
              isRoot={n.id === map.rootId}
              isSelected={selected === n.id}
              onSelect={() => setSelectedId(n.id)}
              onUpdate={(patch) => onUpdateNode(n.id, patch)}
              onDelete={() => onDeleteNode(n.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function MindNode({ node, minX, minY, isRoot, isSelected, onSelect, onUpdate, onDelete }) {
  const { pos, isDragging, handlers } = useDragPosition(node.x, node.y, (p) => onUpdate({ x: p.x, y: p.y }));
  return (
    <div
      className="rw-mind-node"
      style={{
        ...styles.mindNode,
        left: pos.x - minX,
        top: pos.y - minY,
        borderColor: node.color || MINDMAP_PALETTE[0],
        zIndex: isDragging ? 999 : undefined,
        ...(isRoot ? styles.mindNodeRoot : {}),
        ...(isDragging ? styles.mindNodeDragging : {}),
        ...(isSelected ? { boxShadow: `0 0 0 2px ${node.color || MINDMAP_PALETTE[0]}` } : {}),
      }}
      onPointerDown={(e) => {
        onSelect();
        handlers.onPointerDown(e);
      }}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerCancel}
    >
      <input
        data-no-drag
        style={{ ...styles.mindNodeInput, color: isRoot ? "#fff" : "var(--text-primary)" }}
        value={node.text}
        onChange={(e) => onUpdate({ text: e.target.value })}
        onPointerDown={(e) => e.stopPropagation()}
        onFocus={onSelect}
      />
      {!isRoot && (
        <button data-no-drag style={styles.mindNodeDelete} onClick={onDelete} title="Hapus cabang" aria-label="Hapus cabang">
          <X size={11} />
        </button>
      )}
      {!isRoot && (
        <div style={styles.mindColorRow} data-no-drag>
          {MINDMAP_PALETTE.map((c) => (
            <button
              key={c}
              data-no-drag
              style={{ ...styles.mindColorDot, background: c, ...((node.color || MINDMAP_PALETTE[0]) === c ? styles.mindColorDotActive : {}) }}
              onClick={() => onUpdate({ color: c })}
              aria-label="Pilih warna cabang"
            />
          ))}
        </div>
      )}
    </div>
  );
}

const styles = {
  app: { display: "flex", height: "100vh", minHeight: 640, fontFamily: "'Inter', system-ui, sans-serif", background: "var(--app-bg)", color: "var(--text-primary)", position: "relative" },
  topbar: { position: "fixed", top: 0, left: 0, right: 0, height: 56, background: "#111111", color: "#fff", alignItems: "center", gap: 12, padding: "0 14px", zIndex: 10 },
  hamburgerBtn: { background: "transparent", border: "none", color: "#fff", fontSize: 20, cursor: "pointer", padding: 4 },
  topbarTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 16, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  loadingWrap: { display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: "var(--app-bg)", fontFamily: "'Inter', system-ui, sans-serif", color: "var(--text-faint)" },
  loadingText: { fontSize: 14 },

  authWrap: { display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: "#111111", fontFamily: "'Inter', system-ui, sans-serif", padding: 20 },
  authCard: { width: "100%", maxWidth: 340, background: "#1c1c1c", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16, padding: 28, display: "flex", flexDirection: "column", gap: 12, boxShadow: "0 12px 40px rgba(0,0,0,0.5)" },
  authBrand: { display: "flex", alignItems: "baseline", gap: 8, justifyContent: "center" },
  authBrandName: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 22, fontWeight: 700, color: "#fff" },
  authSubtitle: { textAlign: "center", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#9CA0A8", marginBottom: 6 },
  authHint: { fontSize: 12, lineHeight: 1.5, color: "#B7B5AD", background: "rgba(59,130,246,0.12)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: 8, padding: "10px 12px" },
  authInput: { background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 7, padding: "10px 12px", color: "#fff", fontSize: 14, outline: "none" },
  authError: { color: "#F87171", fontSize: 12.5 },
  authSubmitBtn: { background: "#3B82F6", color: "#fff", border: "none", borderRadius: 7, padding: "10px 0", fontSize: 14, fontWeight: 600, cursor: "pointer", marginTop: 4 },

  sidebar: { width: 250, minWidth: 250, background: "var(--sidebar-bg)", borderRight: "1px solid var(--sidebar-border)", color: "#D4D4D4", display: "flex", flexDirection: "column", padding: "20px 14px", gap: 16, overflowY: "auto" },
  brandRow: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  brand: { display: "flex", alignItems: "baseline", gap: 8, padding: "0 6px 6px 6px" },
  brandMark: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 20, color: "#3B82F6" },
  brandName: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 16.5, fontWeight: 700 },
  sidebarCloseBtn: { display: "none", background: "transparent", border: "none", color: "#fff", cursor: "pointer", alignItems: "center" },
  sidebarCollapsed: { width: 68, minWidth: 68, padding: "20px 10px", alignItems: "center" },
  collapseToggleBtn: {
    background: "transparent",
    border: "1px solid rgba(255,255,255,0.15)",
    color: "#C9C7BF",
    borderRadius: 6,
    padding: 5,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
  },
  collapsedTop: { display: "flex", flexDirection: "column", alignItems: "center", gap: 10, width: "100%" },
  collapsedRail: { display: "flex", flexDirection: "column", alignItems: "center", gap: 8, width: "100%", flex: 1, overflowY: "auto", paddingTop: 4 },
  collapsedBottom: { display: "flex", flexDirection: "column", alignItems: "center", gap: 6, width: "100%" },
  collapsedDivider: { width: "60%", height: 1, background: "rgba(255,255,255,0.1)", margin: "4px 0" },
  collapsedIconBtn: {
    background: "transparent",
    border: "1px solid rgba(255,255,255,0.12)",
    color: "#C9C7BF",
    borderRadius: 8,
    padding: 9,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 40,
    height: 40,
  },
  collapsedIconBtnActive: { background: "rgba(59,130,246,0.28)", color: "#fff", borderColor: "#3B82F6" },

  userRow: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 10px", background: "rgba(255,255,255,0.04)", borderRadius: 8 },
  userInfo: { display: "flex", flexDirection: "column", gap: 3 },
  userName: { fontSize: 13.5, fontWeight: 500 },
  userRoleBadge: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 9.5, padding: "2px 6px", borderRadius: 10, background: "rgba(139,141,147,0.25)", color: "#B7B5AD", width: "fit-content" },
  userRoleBadgeAdmin: { background: "rgba(59,130,246,0.28)", color: "#60A5FA" },
  logoutBtn: { background: "transparent", border: "1px solid rgba(255,255,255,0.15)", color: "#C9C7BF", borderRadius: 6, padding: 6, cursor: "pointer", display: "flex", alignItems: "center" },

  wsGroup: { display: "flex", flexDirection: "column", gap: 6 },
  wsHead: { display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase", color: "#7D818C", padding: "0 4px" },
  wsHeadLabel: {},
  wsItem: { display: "flex", alignItems: "center", gap: 5, padding: "8px 10px", borderRadius: 5, fontSize: 13.5, cursor: "pointer", color: "#C9C7BF" },
  wsItemActive: { background: "rgba(255,255,255,0.08)", color: "#fff", boxShadow: "inset 3px 0 0 #3B82F6" },
  wsBadge: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 9.5, padding: "2px 6px", borderRadius: 10, background: "rgba(139,141,147,0.25)", color: "#B7B5AD", flexShrink: 0 },
  wsBadgeTeam: { background: "rgba(59,130,246,0.28)", color: "#60A5FA" },
  iconBtnSmall: { background: "transparent", border: "none", color: "#34D399", cursor: "pointer", display: "flex", alignItems: "center", padding: 2, flexShrink: 0 },
  addWsPanel: { display: "flex", flexDirection: "column", gap: 8, padding: 10, background: "rgba(255,255,255,0.04)", borderRadius: 8, marginTop: 4 },
  addWsInput: { background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 5, padding: "6px 8px", color: "#fff", fontSize: 13, outline: "none" },
  modeToggle: { display: "flex", gap: 6 },
  modeBtn: { flex: 1, padding: "5px 0", fontSize: 11.5, borderRadius: 5, border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "#B7B5AD", cursor: "pointer" },
  modeBtnActive: { background: "#3B82F6", color: "#fff", border: "1px solid #3B82F6", fontWeight: 600 },
  modeHint: { fontSize: 10.5, color: "#9CA0A8", lineHeight: 1.4 },
  createWsBtn: { background: "#10B981", color: "#fff", border: "none", borderRadius: 5, padding: "7px 0", fontSize: 12.5, cursor: "pointer", fontWeight: 500 },
  divider: { height: 1, background: "rgba(255,255,255,0.08)", margin: "2px 0" },
  insightNavItem: { display: "flex", alignItems: "center", gap: 9, padding: "9px 10px", borderRadius: 6, fontSize: 13.5, cursor: "pointer", color: "#C9C7BF" },
  insightNavItemActive: { background: "rgba(255,255,255,0.08)", color: "#fff", boxShadow: "inset 3px 0 0 #3B82F6" },
  tabGroup: { display: "flex", flexDirection: "column", gap: 6 },
  tab: { display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase", padding: "6px 10px", borderRadius: "6px 6px 0 0", fontWeight: 500 },
  tabGold: { background: "rgba(59,130,246,0.18)", color: "#60A5FA" },
  tabMoss: { background: "rgba(16,185,129,0.22)", color: "#34D399" },
  tabRose: { background: "rgba(236,72,153,0.18)", color: "#F472B6" },
  tabViolet: { background: "rgba(139,92,246,0.18)", color: "#A78BFA" },
  tabAdd: { background: "transparent", border: "1px solid currentColor", color: "inherit", borderRadius: 4, width: 18, height: 18, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 },
  list: { display: "flex", flexDirection: "column", gap: 2 },
  listItem: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 10px", borderRadius: 5, fontSize: 13.5, cursor: "pointer", color: "#C9C7BF" },
  listItemActiveGold: { background: "rgba(59,130,246,0.28)", color: "#fff", boxShadow: "inset 3px 0 0 #60A5FA" },
  listItemActiveMoss: { background: "rgba(16,185,129,0.32)", color: "#fff", boxShadow: "inset 3px 0 0 #34D399" },
  listItemActiveRose: { background: "rgba(236,72,153,0.32)", color: "#fff", boxShadow: "inset 3px 0 0 #F472B6" },
  listItemActiveViolet: { background: "rgba(139,92,246,0.32)", color: "#fff", boxShadow: "inset 3px 0 0 #A78BFA" },
  listItemText: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 },
  listItemDelete: { background: "transparent", border: "none", color: "inherit", opacity: 0.7, cursor: "pointer", padding: "0 2px", flexShrink: 0, display: "flex", alignItems: "center" },
  listEmpty: { fontSize: 12, color: "var(--text-muted)", padding: "6px 10px", fontStyle: "italic" },
  main: { flex: 1, overflow: "auto", padding: "28px 32px" },
  teamBanner: { fontSize: 12, color: "#2563EB", background: "rgba(59,130,246,0.12)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: 6, padding: "8px 12px", marginBottom: 18, display: "inline-block" },
  empty: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 8, color: "var(--text-faint)", textAlign: "center" },
  emptyTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 22, color: "var(--text-primary)" },
  emptyText: { fontSize: 14, maxWidth: 340 },
  boardWrap: { display: "flex", flexDirection: "column", gap: 14, height: "100%" },
  boardTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontWeight: 600, border: "none", background: "transparent", outline: "none", color: "var(--text-primary)", padding: "2px 0", width: "100%", boxSizing: "border-box" },
  searchWrap: { display: "flex", flexDirection: "column", gap: 6 },
  searchBox: { position: "relative", display: "flex", alignItems: "center", maxWidth: 420 },
  searchIcon: { position: "absolute", left: 11, color: "var(--text-faint)", pointerEvents: "none" },
  searchInput: { width: "100%", boxSizing: "border-box", padding: "9px 34px 9px 34px", borderRadius: 10, border: "1px solid var(--input-border)", background: "var(--input-bg)", color: "var(--text-primary)", fontSize: 13, outline: "none", fontFamily: "'Inter', system-ui, sans-serif" },
  searchClearBtn: { position: "absolute", right: 8, background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", display: "flex", alignItems: "center", padding: 2 },
  searchMeta: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" },
  searchOtherMonths: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6 },
  searchMonthChip: { border: "1px solid var(--card-border)", background: "var(--surface-solid)", color: "var(--text-primary)", borderRadius: 12, padding: "2px 9px", fontSize: 11, cursor: "pointer" },
  monthTabRow: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  monthNavBtn: { border: "1px solid var(--card-border)", background: "var(--surface-solid)", color: "var(--text-muted)", borderRadius: 6, width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 15, flexShrink: 0 },
  monthTabScroll: { display: "flex", gap: 4, overflowX: "auto", flex: 1, minWidth: 0 },
  monthTab: { position: "relative", flexShrink: 0, border: "1px solid var(--card-border)", background: "var(--surface-solid)", color: "var(--text-muted)", borderRadius: 7, padding: "5px 10px", fontSize: 11.5, fontFamily: "'IBM Plex Mono', monospace", cursor: "pointer", textTransform: "uppercase" },
  monthTabActive: { background: "#3B82F6", borderColor: "#3B82F6", color: "#fff", fontWeight: 600 },
  monthTabDot: { position: "absolute", top: 3, right: 3, width: 5, height: 5, borderRadius: "50%", background: "#10B981" },
  monthTabLabel: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 14, color: "var(--text-primary)", marginLeft: 4, whiteSpace: "nowrap" },
  columnsRow: { display: "flex", gap: 16, alignItems: "flex-start", overflowX: "auto", overflowY: "hidden", paddingBottom: 20, flex: 1, minHeight: 0 },
  column: { background: "var(--surface)", border: "1px solid var(--card-border)", borderRadius: "10px", padding: 12, display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 4px 18px rgba(0,0,0,0.06)", flexShrink: 0, minHeight: 0, maxHeight: "100%" },
  columnDragOver: { boxShadow: "0 0 0 2px #3B82F6 inset" },
  columnHead: { display: "flex", alignItems: "center", gap: 6, flexShrink: 0 },
  columnDot: { width: 8, height: 8, borderRadius: "50%", flexShrink: 0 },
  columnTitle: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11.5, letterSpacing: 0.8, textTransform: "uppercase", border: "none", background: "transparent", outline: "none", color: "var(--text-muted)", flex: 1, minWidth: 0 },
  columnCountBadge: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fontWeight: 700, flexShrink: 0 },
  columnDelete: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", display: "flex", alignItems: "center" },
  cardStack: { display: "flex", flexDirection: "column", gap: 8, flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", paddingRight: 2 },
  card: { background: "var(--surface-strong)", borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6, boxShadow: "0 2px 8px rgba(35,38,43,0.06)", cursor: "grab", border: "1px solid var(--card-border)", flexShrink: 0 },
  cardPriority: { background: "rgba(239,68,68,0.12)", borderColor: "rgba(239,68,68,0.35)" },
  cardTop: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 },
  cardTopActions: { display: "flex", alignItems: "center", gap: 2, flexShrink: 0 },
  checkLabel: { display: "flex", alignItems: "flex-start", gap: 7, cursor: "pointer", flex: 1, minWidth: 0 },
  checkbox: { marginTop: 3, cursor: "pointer", flexShrink: 0 },
  cardText: { fontSize: 13.5, lineHeight: 1.4, color: "var(--text-primary)", fontWeight: 700, wordBreak: "break-word" },
  calendarStarBadge: { flexShrink: 0, marginLeft: 4, verticalAlign: "middle" },
  cardTextDone: { textDecoration: "line-through", color: "var(--text-faint)" },
  cardTitleInput: { flex: 1, fontSize: 13.5, lineHeight: 1.4, fontWeight: 700, fontFamily: "'Inter', system-ui, sans-serif", color: "var(--text-primary)", background: "var(--input-bg)", border: "1px solid #3B82F6", borderRadius: 6, padding: "4px 7px", outline: "none", minWidth: 0, boxSizing: "border-box" },
  cardEditBtn: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center" },
  cardMoveBtn: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", padding: 0 },
  cardMoveBtnDisabled: { opacity: 0.25, cursor: "not-allowed" },
  cardDoneIcon: { color: "#10B981", flexShrink: 0, marginTop: 3 },
  cardPriorityBtn: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center" },
  cardPriorityBtnActive: { color: "#EF4444" },
  cardDelete: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center" },
  typeSelectWrap: { display: "flex", flexDirection: "column", gap: 6 },
  typeSelectRow: { display: "flex", alignItems: "center", gap: 6 },
  typeSelect: { border: "1px solid var(--card-border)", borderRadius: 5, background: "transparent", fontSize: 11.5, color: "var(--text-muted)", outline: "none", padding: "4px 6px", fontFamily: "'Inter', system-ui, sans-serif", flex: 1, minWidth: 0, boxSizing: "border-box" },
  typeCountBadge: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, fontWeight: 600, color: "#fff", background: "#3B82F6", borderRadius: 10, minWidth: 18, height: 18, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 5px", flexShrink: 0 },
  typeQtyInput: { width: 40, border: "1px solid var(--card-border)", borderRadius: 5, background: "var(--input-bg)", fontSize: 11.5, color: "var(--text-primary)", outline: "none", padding: "4px 4px", textAlign: "center", fontFamily: "'IBM Plex Mono', monospace", flexShrink: 0, boxSizing: "border-box" },
  manageTypesBtn: { border: "1px solid var(--card-border)", borderRadius: 5, background: "transparent", color: "var(--text-faint)", padding: "4px 6px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  manageTypesBtnActive: { background: "var(--input-bg)", color: "var(--text-primary)", borderColor: "var(--text-faint)" },
  manageTypesPanel: { border: "1px solid var(--card-border)", borderRadius: 8, background: "var(--input-bg)", padding: 8, display: "flex", flexDirection: "column", gap: 6 },
  manageTypesTitle: { fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase", color: "var(--text-faint)" },
  manageTypesList: { display: "flex", flexDirection: "column", gap: 4, maxHeight: 180, overflowY: "auto" },
  manageTypeRow: { display: "flex", alignItems: "center", gap: 6 },
  manageTypeName: { flex: 1, minWidth: 0, fontSize: 12, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  manageTypeInput: { flex: 1, minWidth: 0, border: "1px dashed var(--input-border)", borderRadius: 5, padding: "4px 6px", fontSize: 12, outline: "none", boxSizing: "border-box", color: "var(--text-primary)", background: "var(--input-bg)" },
  manageTypeIconBtn: { border: "none", borderRadius: 5, background: "transparent", color: "var(--text-faint)", padding: 4, cursor: "pointer", display: "flex", alignItems: "center", flexShrink: 0 },
  manageTypeIconBtnDanger: { border: "none", borderRadius: 5, background: "transparent", color: "#EF4444", padding: 4, cursor: "pointer", display: "flex", alignItems: "center", flexShrink: 0 },
  assigneeReadonly: { fontSize: 11.5, color: "var(--text-muted)", padding: "4px 2px", fontStyle: "italic" },
  assigneeReadonlyHint: { fontSize: 10.5, color: "var(--text-faint)", fontStyle: "italic", lineHeight: 1.4 },
  createdDateLabel: { display: "flex", alignItems: "center", gap: 5, fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: "var(--text-faint)" },
  dateEditBtn: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", display: "flex", alignItems: "center", padding: 0, marginLeft: 2 },
  involvedLabel: { fontSize: 10.5, color: "var(--text-faint)", marginTop: 2 },
  chipRow: { display: "flex", flexWrap: "wrap", gap: 5 },
  chip: { border: "1px solid var(--card-border)", background: "var(--surface-strong)", color: "var(--text-muted)", borderRadius: 12, padding: "3px 9px", fontSize: 10.5, cursor: "pointer" },
  chipActive: { background: "#3B82F6", borderColor: "#3B82F6", color: "#fff" },
  typeAddRow: { display: "flex", gap: 6 },
  addTypeInput: { flex: 1, border: "1px dashed var(--input-border)", borderRadius: 6, padding: "6px 8px", fontSize: 12, outline: "none", boxSizing: "border-box", color: "var(--text-primary)", background: "var(--input-bg)" },
  addTypeConfirmBtn: { border: "none", borderRadius: 6, background: "#10B981", color: "#fff", padding: "0 8px", cursor: "pointer", display: "flex", alignItems: "center" },
  addTypeCancelBtn: { border: "1px solid var(--input-border)", borderRadius: 6, background: "transparent", color: "var(--text-faint)", padding: "0 8px", cursor: "pointer", display: "flex", alignItems: "center" },
  durationPill: { alignSelf: "flex-start", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, padding: "3px 7px", borderRadius: 10, background: "var(--surface-solid)", color: "var(--text-muted)" },
  durationOverdue: { background: "rgba(239,68,68,0.16)", color: "#EF4444" },
  durationDueSoon: { background: "rgba(245,158,11,0.16)", color: "#F59E0B" },
  addCardRow: { marginTop: 2, display: "flex", flexDirection: "column", gap: 6, flexShrink: 0 },
  addCardInput: { width: "100%", border: "1px dashed var(--input-border)", borderRadius: 6, padding: "8px 10px", fontSize: 13, background: "transparent", outline: "none", fontFamily: "'Inter', system-ui, sans-serif", boxSizing: "border-box", color: "var(--text-primary)" },
  durationRow: { display: "flex", gap: 6 },
  durationInput: { width: 60, border: "1px solid var(--input-border)", borderRadius: 6, padding: "6px 8px", fontSize: 12, outline: "none", boxSizing: "border-box", color: "var(--text-primary)", background: "var(--input-bg)" },
  startDateRow: { display: "flex", alignItems: "center", gap: 6 },
  startDateInput: { border: "1px solid var(--input-border)", borderRadius: 6, padding: "6px 8px", fontSize: 12, outline: "none", boxSizing: "border-box", color: "var(--text-primary)", background: "var(--input-bg)", fontFamily: "'IBM Plex Mono', monospace" },
  durationSelect: { border: "1px solid var(--input-border)", borderRadius: 6, padding: "6px 4px", fontSize: 12, outline: "none", background: "var(--input-bg)", color: "var(--text-primary)" },
  durationAddBtn: { flex: 1, border: "none", borderRadius: 6, background: "#3B82F6", color: "#fff", fontSize: 12, cursor: "pointer", fontWeight: 500 },
  durationHint: { fontSize: 10, color: "var(--text-faint)", alignSelf: "center", fontStyle: "italic" },
  submitCardBtn: { border: "none", borderRadius: 6, background: "#3B82F6", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: "0 10px" },
  exportRabBtn: { border: "none", borderRadius: 6, background: "#3B82F6", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, fontFamily: "'Inter', system-ui, sans-serif", whiteSpace: "nowrap" },
  exportWordBtn: { border: "none", borderRadius: 6, background: "#2563EB", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, fontFamily: "'Inter', system-ui, sans-serif", whiteSpace: "nowrap" },
  exportPdfBtn: { border: "none", borderRadius: 6, background: "#EF4444", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, fontFamily: "'Inter', system-ui, sans-serif", whiteSpace: "nowrap" },
  previewRabBtn: { border: "1px solid #3B82F6", borderRadius: 6, background: "transparent", color: "#3B82F6", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, fontFamily: "'Inter', system-ui, sans-serif", whiteSpace: "nowrap" },
  previewRabBtnActive: { background: "#3B82F6", color: "#fff" },
  rabBtnDisabled: { opacity: 0.45, cursor: "not-allowed" },
  addColumnBtn: { minWidth: 140, height: 44, border: "1px dashed #C7C3B6", background: "transparent", borderRadius: 8, color: "var(--text-faint)", fontSize: 13, cursor: "pointer", alignSelf: "flex-start", flexShrink: 0 },
  noteWrap: { display: "flex", flexDirection: "column", gap: 6, height: "100%", maxWidth: 720 },
  noteTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 26, fontWeight: 600, border: "none", background: "transparent", outline: "none", color: "var(--text-primary)" },
  noteMeta: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, color: "var(--text-faint)", marginBottom: 10 },
  noteBody: { flex: 1, border: "none", outline: "none", background: "transparent", resize: "none", fontSize: 15.5, lineHeight: 1.7, color: "var(--text-primary)", fontFamily: "'Inter', system-ui, sans-serif" },

  insightWrap: { display: "flex", flexDirection: "column", gap: 6, maxWidth: 780 },
  insightHeaderRow: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 },
  insightTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 26, fontWeight: 600, color: "var(--text-primary)", margin: 0 },
  insightModeToggle: { display: "flex", gap: 6, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 9, padding: 3 },
  insightModeBtn: { border: "none", background: "transparent", color: "var(--text-muted)", borderRadius: 6, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", fontFamily: "'Inter', system-ui, sans-serif" },
  insightModeBtnActive: { background: "#3B82F6", color: "#fff", fontWeight: 600 },
  monthPickerRow: { display: "flex", alignItems: "center", gap: 6, margin: "4px 0 10px" },
  insightSubtitle: { fontSize: 13.5, color: "var(--text-muted)", lineHeight: 1.5, marginBottom: 6 },
  insightSubtitleSmall: { fontSize: 12, color: "var(--text-faint)", marginBottom: 6 },
  compareControls: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, margin: "6px 0 18px" },
  compareMonthPicker: { display: "flex", flexWrap: "wrap", gap: 6 },
  compareMonthChip: { border: "1px solid var(--card-border)", background: "var(--surface-solid)", color: "var(--text-muted)", borderRadius: 12, padding: "5px 12px", fontSize: 12, cursor: "pointer" },
  compareMonthChipActive: { background: "#10B981", borderColor: "#10B981", color: "#fff" },
  compareChart: { display: "flex", alignItems: "flex-end", gap: 18, height: 220, padding: "18px 10px 0", borderBottom: "1px solid var(--card-border)", overflowX: "auto" },
  compareBarCol: { display: "flex", flexDirection: "column", alignItems: "center", gap: 6, minWidth: 64, height: "100%", justifyContent: "flex-end" },
  compareBarValue: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 15, fontWeight: 700, color: "var(--text-primary)" },
  compareBarTrack: { width: 34, flex: 1, display: "flex", alignItems: "flex-end", background: "var(--surface-solid)", borderRadius: 6, overflow: "hidden" },
  compareBarFill: { width: "100%", background: "linear-gradient(180deg, #60A5FA, #3B82F6)", borderRadius: "6px 6px 0 0", transition: "height 0.3s ease" },
  compareBarLabel: { fontSize: 11, color: "var(--text-muted)", textAlign: "center", whiteSpace: "nowrap" },
  compareSummaryText: { fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.6, marginTop: 14 },
  insightSectionDivider: { height: 1, background: "var(--card-border)", margin: "26px 0 18px" },
  insightSectionHeader: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 4 },
  insightSectionTitle: { display: "flex", alignItems: "center", gap: 8, fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 18, fontWeight: 600, color: "var(--text-primary)", margin: 0 },
  insightTypeSelect: { border: "1px solid var(--card-border)", borderRadius: 8, background: "var(--surface-solid)", color: "var(--text-primary)", fontSize: 12.5, padding: "7px 10px", outline: "none", cursor: "pointer", fontFamily: "'Inter', system-ui, sans-serif" },
  insightTypeGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 10, marginTop: 12 },
  insightTypeCard: { background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 10, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 },
  insightTypeCardHighlight: { borderColor: "#3B82F6", boxShadow: "0 0 0 1px #3B82F6 inset" },
  insightTypeCardCount: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 26, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.1 },
  insightTypeCardName: { fontSize: 12, color: "var(--text-muted)", lineHeight: 1.35 },
  memberStatsTable: { display: "flex", flexDirection: "column", gap: 10, marginTop: 12 },
  memberStatsRow: { display: "flex", alignItems: "center", gap: 14, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 10, padding: "10px 16px" },
  memberStatsName: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)", width: 140, flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  memberStatsBarTrack: { flex: 1, height: 8, borderRadius: 4, background: "var(--card-border)", overflow: "hidden", minWidth: 60 },
  memberStatsBarFill: { height: "100%", background: "linear-gradient(90deg, #10B981, #34D399)", borderRadius: 4, transition: "width 0.3s ease" },
  memberStatsNums: { display: "flex", gap: 10, flexShrink: 0, fontSize: 11.5 },
  memberStatsDone: { color: "#10B981", fontWeight: 600, whiteSpace: "nowrap" },
  memberStatsProgress: { color: "#F59E0B", fontWeight: 600, whiteSpace: "nowrap" },
  insightEmpty: { fontSize: 14, color: "var(--text-faint)", fontStyle: "italic", padding: "24px 0" },
  insightBody: { display: "flex", alignItems: "center", gap: 40, flexWrap: "wrap" },
  donutOuter: { width: 220, height: 220, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxShadow: "0 10px 26px rgba(35,38,43,0.14)" },
  donutInner: { width: 150, height: 150, borderRadius: "50%", background: "var(--surface-solid)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.04)" },
  donutTotal: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 34, fontWeight: 700, color: "var(--text-primary)" },
  donutTotalLabel: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--text-faint)", marginTop: 2 },
  insightStats: { display: "flex", flexDirection: "column", gap: 14 },
  statCard: { display: "flex", alignItems: "center", gap: 12, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 10, padding: "12px 18px", minWidth: 220 },
  statDot: { width: 14, height: 14, borderRadius: "50%", flexShrink: 0 },
  statNumber: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 22, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.1 },
  statLabel: { fontSize: 12.5, color: "var(--text-muted)", marginTop: 2 },
  insightSummaryCard: { marginTop: 26, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 12, padding: "16px 20px", maxWidth: 560 },
  insightSummaryLabel: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, letterSpacing: 0.8, textTransform: "uppercase", color: "var(--text-faint)", marginBottom: 8 },
  insightSummaryText: { fontSize: 14, lineHeight: 1.7, color: "var(--text-primary)" },

  fab: { position: "fixed", bottom: 22, right: 22, width: 52, height: 52, borderRadius: "50%", background: "#3B82F6", color: "#fff", border: "none", boxShadow: "0 4px 14px rgba(59,130,246,0.45)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", zIndex: 40 },
  memberPanel: { position: "fixed", bottom: 86, right: 22, width: 230, background: "var(--modal-bg)", border: "1px solid var(--card-border)", color: "var(--text-primary)", borderRadius: 12, padding: 14, boxShadow: "0 8px 24px rgba(0,0,0,0.3)", zIndex: 40, display: "flex", flexDirection: "column", gap: 10 },
  memberPanelTitle: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: "var(--text-muted)" },
  memberList: { display: "flex", flexDirection: "column", gap: 10, maxHeight: 280, overflowY: "auto" },
  accountGroup: { display: "flex", flexDirection: "column", gap: 4 },
  accountGroupHead: { display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 10.5, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-faint)", padding: "0 6px" },
  accountGroupCount: { fontWeight: 500, opacity: 0.8 },
  accountGroupEmpty: { fontSize: 12, color: "var(--text-faint)", padding: "2px 6px", fontStyle: "italic" },
  memberRow: { display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13, padding: "4px 6px", borderRadius: 5, background: "rgba(255,255,255,0.04)" },
  editAccountRow: { display: "flex", flexDirection: "column", gap: 6, padding: "6px", borderRadius: 5, background: "rgba(255,255,255,0.04)" },
  memberDelete: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", display: "flex", alignItems: "center" },
  memberAddRow: { display: "flex", flexDirection: "column", gap: 6 },
  memberInput: { background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 5, padding: "6px 8px", color: "#fff", fontSize: 13, outline: "none" },
  memberAddBtn: { background: "#10B981", color: "#fff", border: "none", borderRadius: 5, padding: "7px 0", fontSize: 12.5, cursor: "pointer", fontWeight: 500 },

  bellBtn: { position: "relative", width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,0.08)", color: "#fff", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 },
  fullscreenBtn: { position: "fixed", top: 14, right: 14, width: 42, height: 42, borderRadius: "50%", background: "#111111", color: "#fff", border: "none", boxShadow: "0 4px 12px rgba(0,0,0,0.25)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", zIndex: 50 },
  bellBadge: { position: "absolute", top: -3, right: -3, background: "#EF4444", color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, minWidth: 16, height: 16, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" },
  notifBackdrop: { position: "fixed", inset: 0, zIndex: 59, background: "transparent" },
  notifPanel: { position: "fixed", top: 64, width: 280, maxHeight: 380, overflowY: "auto", background: "var(--modal-bg)", border: "1px solid var(--card-border)", color: "var(--text-primary)", borderRadius: 12, padding: 14, boxShadow: "0 8px 24px rgba(0,0,0,0.3)", zIndex: 61, display: "flex", flexDirection: "column", gap: 10 },
  notifTitle: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: "var(--text-muted)" },
  notifEmpty: { fontSize: 12.5, color: "var(--text-faint)", fontStyle: "italic" },
  notifGroup: { display: "flex", flexDirection: "column", gap: 5 },
  notifGroupLabelOverdue: { fontSize: 11, fontWeight: 600, color: "#F87171" },
  notifGroupLabelSoon: { fontSize: 11, fontWeight: 600, color: "#60A5FA" },
  notifItem: { background: "rgba(255,255,255,0.05)", borderRadius: 7, padding: "8px 10px", cursor: "pointer" },
  notifItemText: { fontSize: 12.5, marginBottom: 2 },
  notifItemMeta: { fontSize: 10.5, color: "var(--text-muted)" },

  modalBackdrop: { position: "fixed", inset: 0, background: "var(--modal-overlay)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 },
  modalBox: { background: "var(--modal-bg)", border: "1px solid var(--card-border)", borderRadius: 14, padding: 20, width: "100%", maxWidth: 340, boxShadow: "0 12px 32px rgba(0,0,0,0.25)", display: "flex", flexDirection: "column", gap: 16 },
  modalMessage: { fontSize: 14.5, lineHeight: 1.5, color: "var(--text-primary)" },
  modalActions: { display: "flex", gap: 10, justifyContent: "flex-end" },
  modalCancel: { background: "transparent", border: "1px solid var(--input-border)", color: "var(--text-muted)", borderRadius: 6, padding: "8px 16px", fontSize: 13, cursor: "pointer" },
  modalConfirm: { background: "#EF4444", border: "none", color: "#fff", borderRadius: 6, padding: "8px 16px", fontSize: 13, cursor: "pointer", fontWeight: 500 },
  navBadge: { background: "#EF4444", color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, minWidth: 18, height: 18, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "0 5px" },
  intakeBadge: { display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start", fontSize: 12, color: "#059669", background: "rgba(16,185,129,0.12)", border: "1px solid rgba(16,185,129,0.35)", borderRadius: 6, padding: "6px 10px" },
  intakeBtn: { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)", background: "transparent", border: "1px dashed var(--input-border)", borderRadius: 6, padding: "6px 10px", cursor: "pointer" },
  requestBlock: { ...selectableText, cursor: "default", display: "flex", flexDirection: "column", gap: 3, background: "rgba(59,130,246,0.08)", border: "1px solid rgba(59,130,246,0.25)", borderRadius: 7, padding: "6px 8px" },
  requestHead: { display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "#3B82F6" },
  requestMeta: { fontSize: 11, color: "var(--text-muted)" },
  requestDetails: { marginTop: 2 },
  requestSummary: { fontSize: 11, color: "var(--text-muted)", cursor: "pointer" },
  requestDesc: { ...selectableText, fontSize: 12, lineHeight: 1.5, color: "var(--text-primary)", whiteSpace: "pre-wrap", wordBreak: "break-word", marginTop: 4 },
  requestLink: { display: "inline-block", fontSize: 11.5, color: "#3B82F6", marginTop: 4 },
  acceptBtn: { background: "#10B981", color: "#fff", border: "none", borderRadius: 6, padding: "7px 0", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  acceptedBtn: { background: "rgba(16,185,129,0.14)", color: "#10B981", border: "1px solid rgba(16,185,129,0.4)", borderRadius: 6, padding: "6px 0", fontSize: 11.5, fontWeight: 600, cursor: "pointer" },
  modalOk: { background: "#3B82F6", border: "none", color: "#fff", borderRadius: 6, padding: "8px 16px", fontSize: 13, cursor: "pointer", fontWeight: 500 },

  calendarWrap: { display: "flex", flexDirection: "column", gap: 4, maxWidth: 620, width: "100%", margin: "0 auto" },
  calendarWrapAnnual: { maxWidth: 1600 },
  calendarWrapMonth: { maxWidth: 1100 },
  calendarNavRow: { display: "flex", alignItems: "center", justifyContent: "center", gap: 10, margin: "6px 0 14px" },
  calendarGrid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 },
  calendarWeekdayCell: { textAlign: "center", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--text-faint)", padding: "4px 0" },
  calendarWeekdayCellWeekend: { color: "#EF4444" },
  calendarEmptyCell: { aspectRatio: "1 / 1" },
  calendarDayCell: {
    position: "relative",
    aspectRatio: "1 / 1",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    background: "var(--surface-solid)",
    border: "1px solid var(--card-border)",
    cursor: "pointer",
    fontSize: 13,
    color: "var(--text-primary)",
    WebkitTapHighlightColor: "transparent",
    userSelect: "none",
    outline: "none",
  },
  calendarDayCellToday: { borderColor: "#10B981", boxShadow: "0 0 0 1px #10B981 inset" },
  calendarDayCellWeekend: { color: "#EF4444" },
  calendarDayCellSelected: { background: "#3B82F6", borderColor: "#3B82F6", color: "#fff" },
  calendarDayNum: { fontWeight: 600 },
  calendarDayBadge: { position: "absolute", top: 3, right: 3, fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, fontWeight: 700, color: "#fff", background: "#EF4444", borderRadius: 8, minWidth: 14, height: 14, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 3px" },
  calendarPanel: { marginTop: 20, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 },
  calendarPanelTitle: { fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: "-0.02em", fontSize: 16, fontWeight: 600, color: "var(--text-primary)" },
  calendarNoteList: { display: "flex", flexDirection: "column", gap: 8 },
  calendarNoteItem: { display: "flex", alignItems: "center", gap: 10, background: "var(--surface-strong)", border: "1px solid var(--card-border)", borderRadius: 8, padding: "8px 10px" },
  calendarNoteMeta: { fontSize: 10.5, color: "var(--text-faint)", flexShrink: 0, whiteSpace: "nowrap" },
  calendarAddRow: { marginTop: 2, display: "flex", flexDirection: "column", gap: 6 },
  calendarAddSelectRow: { display: "flex", gap: 6, flexWrap: "wrap" },

  calendarModeToggle: { display: "flex", gap: 6, marginBottom: 4 },
  calendarModeBtn: { padding: "6px 14px", borderRadius: 8, border: "1px solid var(--card-border)", background: "var(--surface-solid)", color: "var(--text-muted)", fontSize: 12.5, cursor: "pointer", fontWeight: 500 },
  calendarModeBtnActive: { background: "#3B82F6", borderColor: "#3B82F6", color: "#fff" },

  rabExportPanel: { display: "flex", flexDirection: "column", gap: 8, background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 10, padding: "12px 14px", marginBottom: 4 },
  rabRangeRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  rabInputRow: { display: "flex", alignItems: "center", gap: 8 },

  annualGrid: { display: "grid", gap: 14, flex: "1 1 700px", minWidth: 0 },
  monthMainCol: { flex: "1 1 480px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 },
  annualLayoutRow: { display: "flex", gap: 20, alignItems: "flex-start", flexWrap: "wrap", width: "100%" },
  annualSummaryCol: {
    flex: "1 1 380px",
    minWidth: 300,
    maxWidth: 720,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  annualSummaryPanel: {
    display: "flex",
    flexDirection: "column",
    background: "var(--surface-solid)",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    overflow: "hidden",
  },
  annualTotalTab: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    background: "#8a7a52",
    border: "1px solid #a3915f",
    borderRadius: 10,
    padding: "12px 16px",
  },
  annualTotalLabel: { fontFamily: "'Inter', system-ui, sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 0.3, textTransform: "uppercase", color: "#fff" },
  annualTotalValue: { fontFamily: "'IBM Plex Mono', monospace", fontWeight: 700, fontSize: 15.5, color: "#fff" },
  annualSummaryHeader: {
    flexShrink: 0,
    fontFamily: "'Inter', system-ui, sans-serif",
    fontWeight: 700,
    fontSize: 13,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    color: "#fff",
    background: "#8a7a52",
    padding: "10px 14px",
  },
  annualSummaryTable: { display: "flex", flexDirection: "column", padding: "0 14px 10px" },
  annualSummaryHeadRow: {
    flexShrink: 0,
    display: "flex",
    gap: 8,
    padding: "8px 4px 6px",
    borderBottom: "2px solid var(--card-border)",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: 9.5,
    letterSpacing: 0.5,
    textTransform: "uppercase",
    color: "var(--text-faint)",
  },
  annualSummaryList: { columnWidth: 300, columnGap: 20 },
  annualSummaryRow: { display: "flex", gap: 8, padding: "6px 4px", borderBottom: "1px solid var(--card-border)", cursor: "pointer", alignItems: "baseline", breakInside: "avoid", WebkitColumnBreakInside: "avoid" },
  annualSummaryItemActive: { background: "rgba(59,130,246,0.15)" },
  annualSummaryColNo: { flex: "0 0 22px", fontSize: 11, color: "var(--text-faint)" },
  annualSummaryColDate: { flex: "0 0 92px", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: "var(--text-muted)" },
  annualSummaryColName: { flex: "1 1 auto", fontSize: 12, color: "var(--text-primary)", fontWeight: 600, lineHeight: 1.3 },
  annualSummaryColRab: { flex: "0 0 78px", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: "var(--text-muted)", textAlign: "right" },
  annualMonthCard: { background: "var(--surface-solid)", border: "1px solid var(--card-border)", borderRadius: 10, padding: 10 },
  annualMonthTitle: { fontFamily: "'Inter', system-ui, sans-serif", fontWeight: 600, fontSize: 13, color: "var(--text-primary)", marginBottom: 6, textAlign: "center" },
  annualMiniGrid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 },
  annualWeekdayCell: { textAlign: "center", fontFamily: "'IBM Plex Mono', monospace", fontSize: 8.5, color: "var(--text-faint)", padding: "2px 0" },
  annualDayCell: {
    position: "relative",
    aspectRatio: "1 / 1",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 10.5,
    borderRadius: 4,
    cursor: "pointer",
    color: "var(--text-muted)",
    border: "1px solid transparent",
  },
  annualDayCellHasNotes: { background: "#1e3a66", color: "#fff", fontWeight: 700, border: "1px solid #3a6ea5" },
  annualDayCellSelected: { background: "#3B82F6", borderColor: "#3B82F6", color: "#fff", fontWeight: 700, opacity: 1, boxShadow: "0 0 0 3px rgba(59,130,246,0.35)", transition: "none" },
  annualDayCellDim: { opacity: 0.4 },
  annualDayCellWeekend: { color: "#EF4444" },
  annualDayBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: 8,
    fontWeight: 700,
    color: "#fff",
    background: "#EF4444",
    borderRadius: 7,
    minWidth: 13,
    height: 13,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0 2px",
    lineHeight: 1,
    boxShadow: "0 0 0 2px var(--surface-solid)",
  },


  calendarDialogHeadRow: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },

  moodWrap: { display: "flex", flexDirection: "column", gap: 4, maxWidth: 1100 },
  moodToolbar: { display: "flex", alignItems: "center", gap: 12, margin: "4px 0 16px", flexWrap: "wrap" },
  moodAddBtn: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    background: "#EC4899",
    color: "#fff",
    border: "none",
    borderRadius: 8,
    padding: "8px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  },
  moodHint: { fontSize: 12, color: "var(--text-faint)" },
  moodCanvas: {
    position: "relative",
    minHeight: 560,
    width: "100%",
    border: "1px dashed var(--card-border)",
    borderRadius: 12,
    overflow: "auto",
    background: "var(--surface-solid)",
    backgroundImage: "radial-gradient(var(--card-border) 1px, transparent 1px)",
    backgroundSize: "18px 18px",
  },
  moodEmpty: { position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", color: "var(--text-faint)", fontSize: 13, textAlign: "center", width: 260 },
  moodItem: {
    position: "absolute",
    width: 190,
    borderRadius: 10,
    padding: 10,
    boxShadow: "0 6px 16px rgba(0,0,0,0.15)",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    cursor: "grab",
    touchAction: "none",
    WebkitTapHighlightColor: "transparent",
    WebkitTouchCallout: "none",
    WebkitUserSelect: "none",
    userSelect: "none",
    transition: "box-shadow 0.15s ease, transform 0.15s ease",
  },
  moodItemDragging: { boxShadow: "0 14px 30px rgba(0,0,0,0.3)", transform: "scale(1.03)", cursor: "grabbing", zIndex: 999 },
  moodItemTop: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 },
  moodColorRow: { display: "flex", gap: 4, flexWrap: "wrap" },
  moodColorDot: { width: 13, height: 13, borderRadius: "50%", border: "1px solid rgba(0,0,0,0.15)", cursor: "pointer", padding: 0 },
  moodColorDotActive: { boxShadow: "0 0 0 2px rgba(0,0,0,0.35)" },
  moodItemDelete: { background: "transparent", border: "none", color: "rgba(0,0,0,0.45)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center" },
  moodItemText: {
    width: "100%",
    minHeight: 90,
    resize: "vertical",
    border: "none",
    background: "transparent",
    outline: "none",
    fontSize: 13,
    lineHeight: 1.5,
    color: "#1F2937",
    fontFamily: "'Inter', system-ui, sans-serif",
    boxSizing: "border-box",
    WebkitTouchCallout: "default",
    WebkitUserSelect: "text",
    userSelect: "text",
  },

  mindCanvas: {
    position: "relative",
    minHeight: 560,
    width: "100%",
    border: "1px dashed var(--card-border)",
    borderRadius: 12,
    overflow: "auto",
    background: "var(--surface-solid)",
    backgroundImage: "radial-gradient(var(--card-border) 1px, transparent 1px)",
    backgroundSize: "18px 18px",
  },
  mindNode: {
    position: "absolute",
    minWidth: 130,
    maxWidth: 190,
    transform: "translate(-50%, -50%)",
    background: "var(--surface-strong)",
    border: "2px solid",
    borderRadius: 10,
    padding: "8px 10px",
    display: "flex",
    alignItems: "center",
    gap: 6,
    cursor: "grab",
    touchAction: "none",
    WebkitTapHighlightColor: "transparent",
    WebkitTouchCallout: "none",
    WebkitUserSelect: "none",
    userSelect: "none",
    boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
    transition: "box-shadow 0.15s ease",
  },
  mindNodeDragging: { boxShadow: "0 14px 30px rgba(0,0,0,0.3)", cursor: "grabbing", zIndex: 999 },
  mindNodeRoot: { background: "#3B82F6", borderColor: "#3B82F6", fontWeight: 700 },
  mindNodeInput: {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    background: "transparent",
    fontSize: 13,
    fontFamily: "'Inter', system-ui, sans-serif",
    fontWeight: 600,
    WebkitTouchCallout: "default",
    WebkitUserSelect: "text",
    userSelect: "text",
  },
  mindNodeDelete: { background: "transparent", border: "none", color: "var(--text-faint)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center" },
  mindColorRow: { position: "absolute", bottom: -16, left: 6, display: "flex", gap: 3 },
  mindColorDot: { width: 10, height: 10, borderRadius: "50%", border: "1px solid var(--card-border)", cursor: "pointer", padding: 0 },
  mindColorDotActive: { boxShadow: "0 0 0 2px rgba(0,0,0,0.35)" },
};
