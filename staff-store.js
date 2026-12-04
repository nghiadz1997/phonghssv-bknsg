// Quản lý danh sách cố định 11 nhân sự Phòng HSSV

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

// Xóa cache cũ nếu từng lưu thêm nhân sự ngoài danh sách 11 người
try {
  localStorage.removeItem(STAFF_LIST_CACHE_KEY);
} catch {
  // Bỏ qua
}

const cachedStaffList = buildDefaultStaffList();

/**
 * Trả về đúng danh sách 11 nhân sự chuẩn Phòng HSSV
 */
export function getStaffListCache() {
  return cachedStaffList;
}

/**
 * Trả về đúng danh sách 11 nhân sự chuẩn (không gộp tài khoản dùng chung hay nhân sự ngoài danh sách)
 */
export async function loadStaffMembers() {
  return cachedStaffList;
}

export async function addStaffMember() {
  throw new Error("Danh sách nhân sự được cố định gồm 11 Thầy/Cô Phòng HSSV.");
}

export async function removeCustomStaffMember() {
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
