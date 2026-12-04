// Quản lý danh sách nhân sự dùng chung (kết hợp STAFF_LIST mặc định + collection staff_members trên Firestore)

import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { STAFF_LIST, getStaffKey } from "./constants.js";

const ACTIVE_STAFF_STORAGE_KEY = "hssv_active_staff_key";
const STAFF_LIST_CACHE_KEY = "hssv_staff_list_v1";

function buildDefaultStaffList() {
  return STAFF_LIST.map((s) => ({
    staffKey: getStaffKey(s.fullName),
    fullName: s.fullName,
    sheetName: s.sheetName || s.fullName,
    position: s.position || "Nhân Viên",
    isDefault: true
  }));
}

function readCachedStaffList() {
  try {
    const raw = localStorage.getItem(STAFF_LIST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedStaffList(list) {
  try {
    localStorage.setItem(STAFF_LIST_CACHE_KEY, JSON.stringify(list));
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

let cachedStaffList = readCachedStaffList() || buildDefaultStaffList();

/**
 * Trả về danh sách nhân sự đã cache hiện tại
 */
export function getStaffListCache() {
  return cachedStaffList;
}

/**
 * Tải danh sách nhân sự từ Firestore `staff_members` và gộp với `STAFF_LIST` mặc định
 */
export async function loadStaffMembers() {
  const mapByKey = new Map();

  STAFF_LIST.forEach((s) => {
    const key = getStaffKey(s.fullName);
    mapByKey.set(key, {
      staffKey: key,
      fullName: s.fullName,
      sheetName: s.sheetName || s.fullName,
      position: s.position || "Nhân Viên",
      isDefault: true
    });
  });

  try {
    const snap = await getDocs(collection(db, "staff_members"));
    const extras = [];
    snap.forEach((d) => {
      const data = d.data() || {};
      const fullName = (data.fullName || "").trim();
      if (!fullName) return;
      const key = data.staffKey || getStaffKey(fullName);
      if (mapByKey.has(key)) {
        const existing = mapByKey.get(key);
        mapByKey.set(key, {
          ...existing,
          position: data.position || existing.position
        });
      } else {
        extras.push({
          staffKey: key,
          fullName,
          sheetName: data.sheetName || fullName,
          position: data.position || "Nhân Viên",
          isDefault: false
        });
      }
    });

    extras.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
    cachedStaffList = [...mapByKey.values(), ...extras];
    writeCachedStaffList(cachedStaffList);
  } catch (err) {
    console.warn("Không thể tải collection staff_members, dùng danh sách mặc định:", err);
    if (!cachedStaffList.length) {
      cachedStaffList = [...mapByKey.values()];
    }
  }

  return cachedStaffList;
}

/**
 * Thêm nhân sự mới vào collection `staff_members`
 */
export async function addStaffMember(fullName, position = "Nhân Viên") {
  const cleanName = String(fullName || "").trim();
  if (!cleanName) {
    throw new Error("Vui lòng nhập họ tên nhân sự.");
  }

  const staffKey = getStaffKey(cleanName);
  const existing = cachedStaffList.find(
    (s) => s.staffKey === staffKey || s.fullName.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (existing) {
    return { member: existing, existed: true };
  }

  const member = {
    staffKey,
    fullName: cleanName,
    sheetName: cleanName.slice(0, 31),
    position: position || "Nhân Viên",
    isDefault: false
  };

  await setDoc(
    doc(db, "staff_members", staffKey),
    {
      staffKey,
      fullName: member.fullName,
      sheetName: member.sheetName,
      position: member.position,
      createdAt: serverTimestamp()
    },
    { merge: true }
  );

  cachedStaffList = [...cachedStaffList, member];
  writeCachedStaffList(cachedStaffList);
  return { member, existed: false };
}

/**
 * Xóa nhân sự tùy chỉnh khỏi collection `staff_members`
 */
export async function removeCustomStaffMember(staffKey) {
  await deleteDoc(doc(db, "staff_members", staffKey));
  cachedStaffList = cachedStaffList.filter((s) => s.staffKey !== staffKey || s.isDefault);
  writeCachedStaffList(cachedStaffList);
  return cachedStaffList;
}

/**
 * Lưu / Đọc staffKey đang chọn trong localStorage
 */
export function getSavedActiveStaffKey() {
  try {
    return localStorage.getItem(ACTIVE_STAFF_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveActiveStaffKey(staffKey) {
  try {
    if (staffKey) {
      localStorage.setItem(ACTIVE_STAFF_STORAGE_KEY, staffKey);
    } else {
      localStorage.removeItem(ACTIVE_STAFF_STORAGE_KEY);
    }
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}
