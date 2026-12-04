// Module Xác thực & Phân quyền bằng Firebase Authentication + Firestore users/{uid}

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, SUPER_ADMIN_EMAIL } from "./firebase-config.js";
import { STAFF_ACCOUNTS, SHARED_ACCOUNT_EMAIL, resolveUserPosition, getRoleForPosition } from "./constants.js";

const PROFILE_CACHE_PREFIX = "hssv_profile_v1_";

function readCachedProfile(uid) {
  try {
    const raw = localStorage.getItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(uid, profile) {
  try {
    if (profile) {
      localStorage.setItem(`${PROFILE_CACHE_PREFIX}${uid}`, JSON.stringify(profile));
    } else {
      localStorage.removeItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    }
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

function normalizeProfile(data) {
  const position = resolveUserPosition(data);
  return {
    ...data,
    position,
    role: data.role || getRoleForPosition(position)
  };
}

/**
 * Chuyển đổi mã lỗi Firebase Auth sang thông báo tiếng Việt dễ hiểu
 */
export function mapAuthError(error) {
  const code = error?.code || "";
  switch (code) {
    case "auth/invalid-email":
      return "Địa chỉ email không đúng định dạng.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Email hoặc mật khẩu không chính xác.";
    case "auth/too-many-requests":
      return "Thiết bị/mạng đang thử đăng nhập quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.";
    case "auth/weak-password":
      return "Mật khẩu mới quá yếu (tối thiểu 6 ký tự).";
    case "auth/requires-recent-login":
      return "Phiên đăng nhập đã cũ. Vui lòng nhập mật khẩu hiện tại hoặc đăng nhập lại để đổi mật khẩu.";
    case "auth/network-request-failed":
      return "Lỗi kết nối mạng. Vui lòng kiểm tra Internet.";
    default:
      return error?.message || "Đã xảy ra lỗi xác thực.";
  }
}

/**
 * Đăng nhập bằng Email & Mật khẩu
 */
export async function loginWithEmail(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

/**
 * Đăng xuất tài khoản hiện tại
 */
export async function logoutUser() {
  const uid = auth.currentUser?.uid;
  if (uid) writeCachedProfile(uid, null);
  await signOut(auth);
}

/**
 * Đổi mật khẩu cho tài khoản đang đăng nhập
 * Hỗ trợ xác thực lại (reauthenticate) nếu người dùng nhập mật khẩu hiện tại
 */
export async function changeCurrentUserPassword(currentPassword, newPassword) {
  const user = auth.currentUser;
  if (!user) throw new Error("Không tìm thấy phiên đăng nhập.");

  if (currentPassword) {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
  }
  await updatePassword(user, newPassword);
}

/**
 * Trả về hồ sơ tức thì cho các tài khoản hệ thống (Super Admin, Lãnh đạo mặc định, Tài khoản Dùng chung)
 * Đồng thời đồng bộ nền lên Firestore users/{uid} mà không chặn tiến trình đăng nhập.
 */
function buildInstantSystemProfile(user) {
  const emailLower = (user.email || "").trim().toLowerCase();

  if (emailLower === SUPER_ADMIN_EMAIL.toLowerCase()) {
    return {
      uid: user.uid,
      email: user.email,
      fullName: "Quản trị viên (Super Admin)",
      sheetName: "",
      position: "Trưởng Phòng",
      role: "admin"
    };
  }

  if (emailLower === "admin.hssv@namsaigon.edu.vn") {
    const matchedAdmin = STAFF_ACCOUNTS.find((acc) => acc.email.toLowerCase() === emailLower);
    return {
      uid: user.uid,
      email: user.email,
      fullName: matchedAdmin ? matchedAdmin.fullName : "Lãnh đạo Phòng HSSV",
      sheetName: "",
      position: "Trưởng Phòng",
      role: "admin"
    };
  }

  if (emailLower === SHARED_ACCOUNT_EMAIL.toLowerCase()) {
    return {
      uid: user.uid,
      email: user.email,
      fullName: "Phòng HSSV (Dùng chung)",
      sheetName: "",
      position: "Nhân Viên",
      role: "shared",
      isSharedAccount: true
    };
  }

  return null;
}

/**
 * Đọc document users/{user.uid} tối ưu tốc độ:
 * - Tài khoản dùng chung & Admin mặc định trả về ngay tức thì (không chặn chờ mạng, hỗ trợ đăng nhập nhiều máy cùng lúc).
 * - Tài khoản cá nhân ưu tiên đọc cache cục bộ trước, đồng bộ Firestore nền để phản hồi nhanh.
 */
export async function fetchUserProfile(user) {
  const userRef = doc(db, "users", user.uid);
  const systemProfile = buildInstantSystemProfile(user);

  if (systemProfile) {
    writeCachedProfile(user.uid, systemProfile);
    // Đồng bộ nền (fire-and-forget) để không làm chậm hay lỗi phiên đăng nhập nhiều máy
    getDoc(userRef)
      .then((snap) => {
        if (!snap.exists()) {
          return setDoc(userRef, systemProfile, { merge: true });
        }
        return null;
      })
      .catch((err) => console.warn("Đồng bộ nền hồ sơ hệ thống:", err?.code || err?.message));
    return systemProfile;
  }

  const cached = readCachedProfile(user.uid);
  if (cached) {
    // Làm mới hồ sơ nền để cập nhật thay đổi chức vụ mới nhất
    getDoc(userRef)
      .then((snap) => {
        if (snap.exists()) {
          writeCachedProfile(user.uid, normalizeProfile(snap.data()));
        }
      })
      .catch(() => {});
    return normalizeProfile(cached);
  }

  const snap = await getDoc(userRef);
  if (snap.exists()) {
    const normalized = normalizeProfile(snap.data());
    writeCachedProfile(user.uid, normalized);
    return normalized;
  }

  return null;
}

/**
 * Lắng nghe thay đổi trạng thái đăng nhập Firebase Auth
 */
export function subscribeAuthState(callback) {
  return onAuthStateChanged(auth, callback);
}
