// Entry point điều phối Xác thực, Phân quyền & Các Modal dùng chung

import {
  subscribeAuthState,
  loginWithEmail,
  logoutUser,
  changeCurrentUserPassword,
  fetchUserProfile,
  mapAuthError
} from "./auth.js";
import { initUserView, setUserViewActiveStaff, syncUserViewStaffOptions } from "./user-view.js";
import { initAdminView, refreshAdminStaffDirectory } from "./admin-view.js";
import { SUPER_ADMIN_EMAIL } from "./firebase-config.js";
import {
  showToast,
  escapeHtml,
  isLeaderProfile,
  resolveUserPosition,
  SHARED_ACCOUNT_EMAIL,
  getStaffKey,
  getTodayLocalISO,
  getFirstDayOfMonthISO,
  addDaysISO
} from "./constants.js";
import {
  loadStaffMembers,
  getStaffListCache,
  addStaffMember,
  removeCustomStaffMember,
  getSavedActiveStaffKey,
  saveActiveStaffKey
} from "./staff-store.js";

let activeExportCallback = null;
let currentAuthUser = null;
let currentAuthProfile = null;
let currentIsLeader = false;
let currentIsSuperAdmin = false;
let currentIsShared = false;
let activeStaffMember = null;
let activeWorkspaceTab = "work"; // "work" | "dashboard"
let adminViewInitializedForSession = false;
let userViewInitializedForSession = false;

function showScreen(screenId) {
  const screens = ["loading-screen", "login-screen", "app-shell"];
  screens.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === screenId) el.classList.remove("hidden");
    else el.classList.add("hidden");
  });
}

function showRoleView(role) {
  const userView = document.getElementById("user-view");
  const adminView = document.getElementById("admin-view");
  if (role === "admin") {
    adminView.classList.remove("hidden");
    userView.classList.add("hidden");
  } else {
    userView.classList.remove("hidden");
    adminView.classList.add("hidden");
  }
}

function updateStaffIndicators(staff) {
  const name = staff?.fullName || "Chưa chọn";
  const headerName = document.getElementById("header-active-staff-name");
  const wsName = document.getElementById("workspace-active-staff-name");
  if (headerName) headerName.textContent = name;
  if (wsName) wsName.textContent = name;
}

function updateWorkspaceNavButtons(tab) {
  activeWorkspaceTab = tab;
  const workBtn = document.getElementById("btn-nav-work");
  const dashBtn = document.getElementById("btn-nav-dashboard");
  const activeCls =
    "inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold bg-nsg-blue text-white shadow-sm transition";
  const inactiveCls =
    "inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition";

  if (workBtn && dashBtn) {
    workBtn.className = tab === "work" ? activeCls : inactiveCls;
    dashBtn.className = tab === "dashboard" ? activeCls : inactiveCls;
  }
}

async function switchWorkspaceTab(tab) {
  if (!currentAuthUser || !currentAuthProfile) return;
  updateWorkspaceNavButtons(tab);

  if (tab === "dashboard") {
    showRoleView("admin");
    if (!adminViewInitializedForSession) {
      adminViewInitializedForSession = true;
      await initAdminView({ isLeader: currentIsLeader, isSuperAdmin: currentIsSuperAdmin });
    } else {
      refreshAdminStaffDirectory();
    }
  } else {
    showRoleView("user");
    if (!userViewInitializedForSession) {
      userViewInitializedForSession = true;
      await initUserView(currentAuthUser, currentAuthProfile, {
        isShared: currentIsShared || currentIsLeader,
        activeStaff: activeStaffMember,
        onStaffChanged: handleActiveStaffSelected
      });
    } else if (activeStaffMember) {
      await setUserViewActiveStaff(activeStaffMember);
    }
  }
}

function renderStaffPickerGrid(filterText = "") {
  const grid = document.getElementById("staff-picker-grid");
  if (!grid) return;

  const list = getStaffListCache();
  const q = filterText.trim().toLowerCase();
  const filtered = q
    ? list.filter(
        (s) =>
          s.fullName.toLowerCase().includes(q) ||
          (s.position || "").toLowerCase().includes(q)
      )
    : list;

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="col-span-full text-center py-6 text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">Không tìm thấy nhân sự phù hợp. Bạn có thể thêm tên mới ở bên dưới.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((s) => {
      const isSelected = activeStaffMember && activeStaffMember.staffKey === s.staffKey;
      const cardCls = isSelected
        ? "border-nsg-blue bg-blue-50 ring-2 ring-nsg-blue/30"
        : "border-slate-200 bg-white hover:border-nsg-blue/50 hover:bg-slate-50";
      return `
        <div class="relative group">
          <button
            type="button"
            data-staff-key="${escapeHtml(s.staffKey)}"
            class="w-full text-left p-3 rounded-xl border transition flex items-center justify-between gap-2 ${cardCls}"
          >
            <div class="min-w-0">
              <div class="font-bold text-sm text-slate-800 truncate">${escapeHtml(s.fullName)}</div>
              ${currentIsSuperAdmin ? `<div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(s.position || "Nhân Viên")}</div>` : ""}
            </div>
            ${
              isSelected
                ? `<span class="shrink-0 px-2 py-0.5 rounded-full bg-nsg-blue text-white text-[10px] font-bold">Đang chọn</span>`
                : `<span class="shrink-0 text-xs text-slate-400 group-hover:text-nsg-blue font-semibold">Chọn →</span>`
            }
          </button>
          ${
            !s.isDefault
              ? `<button
                  type="button"
                  data-remove-staff="${escapeHtml(s.staffKey)}"
                  title="Xóa tên này khỏi danh sách"
                  class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold shadow hidden group-hover:flex items-center justify-center"
                >&times;</button>`
              : ""
          }
        </div>`;
    })
    .join("");
}

function openStaffPickerModal() {
  const modal = document.getElementById("staff-picker-modal");
  const searchEl = document.getElementById("staff-picker-search");
  const posSelect = document.getElementById("staff-picker-new-position");
  if (!modal) return;
  if (searchEl) searchEl.value = "";
  if (posSelect) {
    posSelect.classList.toggle("hidden", !currentIsSuperAdmin);
    posSelect.style.display = currentIsSuperAdmin ? "" : "none";
  }
  renderStaffPickerGrid("");
  modal.classList.remove("hidden");
}

function closeStaffPickerModal() {
  document.getElementById("staff-picker-modal")?.classList.add("hidden");
}

async function handleActiveStaffSelected(staff, { closeModal = false } = {}) {
  if (!staff) return;
  activeStaffMember = staff;
  saveActiveStaffKey(staff.staffKey);
  updateStaffIndicators(staff);
  syncUserViewStaffOptions(staff.staffKey);
  renderStaffPickerGrid(document.getElementById("staff-picker-search")?.value || "");

  if (closeModal) {
    closeStaffPickerModal();
  }

  if (activeWorkspaceTab === "work") {
    if (!userViewInitializedForSession && currentAuthUser && currentAuthProfile) {
      userViewInitializedForSession = true;
      await initUserView(currentAuthUser, currentAuthProfile, {
        isShared: currentIsShared || currentIsLeader,
        activeStaff: activeStaffMember,
        onStaffChanged: handleActiveStaffSelected
      });
    } else {
      await setUserViewActiveStaff(staff);
    }
  }
}

/**
 * Mở Modal chọn khoảng ngày Xuất Excel (dùng chung cho cả Admin và User)
 */
window.openExportExcelModal = function ({ mode, defaultFrom, defaultTo, defaultStaffKey = "ALL", onConfirm }) {
  activeExportCallback = onConfirm;
  const modal = document.getElementById("export-excel-modal");
  const subtitle = document.getElementById("export-modal-subtitle");
  const fromInput = document.getElementById("export-from-date");
  const toInput = document.getElementById("export-to-date");
  const scopeWrap = document.getElementById("export-scope-wrap");
  const scopeSelect = document.getElementById("export-staff-scope");

  const staffList = getStaffListCache();
  if (mode === "admin" && scopeWrap && scopeSelect) {
    scopeWrap.classList.remove("hidden");
    scopeSelect.innerHTML =
      `<option value="ALL">Tất cả mọi người (${staffList.length} nhân sự — mỗi người 1 sheet)</option>` +
      staffList
        .map((s) => `<option value="${escapeHtml(s.staffKey)}">Chỉ xuất: ${escapeHtml(s.fullName)}</option>`)
        .join("");
    scopeSelect.value =
      defaultStaffKey && staffList.some((s) => s.staffKey === defaultStaffKey) ? defaultStaffKey : "ALL";
  } else if (scopeWrap) {
    scopeWrap.classList.add("hidden");
  }

  subtitle.textContent =
    mode === "admin"
      ? "Chọn xuất cho tất cả mọi người hoặc từng nhân sự theo Ngày / Tuần / Tháng / Quý (phôi A4 ngang)."
      : "Xuất báo cáo cá nhân theo Ngày / Tuần / Tháng / Quý chuẩn phôi hành chính của trường.";

  fromInput.value = defaultFrom;
  toInput.value = defaultTo;
  modal.classList.remove("hidden");
};

function setupModalsAndAuthEvents() {
  // Form Đăng nhập
  const loginForm = document.getElementById("login-form");
  const loginErrorBox = document.getElementById("login-error-box");

  loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginErrorBox.classList.add("hidden");
    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    const submitBtn = document.getElementById("btn-login-submit");

    const oldHtml = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Đang đăng nhập...`;

    try {
      await loginWithEmail(email, password);
      loginForm.reset();
    } catch (err) {
      loginErrorBox.textContent = mapAuthError(err);
      loginErrorBox.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = oldHtml;
    }
  });

  // Hiện/ẩn mật khẩu ở form đăng nhập
  document.getElementById("btn-toggle-login-pwd")?.addEventListener("click", () => {
    const input = document.getElementById("login-password");
    const isPwd = input.type === "password";
    input.type = isPwd ? "text" : "password";
  });

  // Nút Đăng xuất
  document.getElementById("btn-logout")?.addEventListener("click", async () => {
    try {
      await logoutUser();
      showToast("Đã đăng xuất.", "info", 2000);
    } catch (err) {
      showToast("Lỗi đăng xuất: " + err.message, "error");
    }
  });

  // Modal Đổi mật khẩu trên Header
  const pwdModal = document.getElementById("change-password-modal");
  const pwdForm = document.getElementById("change-password-form");
  const pwdErr = document.getElementById("change-password-error");

  document.getElementById("btn-open-change-password")?.addEventListener("click", () => {
    if (!currentIsLeader) {
      showToast("Chỉ tài khoản Quản trị (Admin) mới được phép đổi mật khẩu.", "warning");
      return;
    }
    pwdErr.classList.add("hidden");
    pwdForm.reset();
    pwdModal.classList.remove("hidden");
  });

  document.getElementById("btn-close-change-password")?.addEventListener("click", () => {
    pwdModal.classList.add("hidden");
  });

  pwdForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentIsLeader) {
      pwdModal.classList.add("hidden");
      showToast("Chỉ tài khoản Quản trị (Admin) mới được phép đổi mật khẩu.", "warning");
      return;
    }
    pwdErr.classList.add("hidden");

    const currentPwd = document.getElementById("cp-current-password").value;
    const newPwd = document.getElementById("cp-new-password").value;
    const confirmPwd = document.getElementById("cp-confirm-password").value;

    if (newPwd.length < 6) {
      pwdErr.textContent = "Mật khẩu mới phải có ít nhất 6 ký tự.";
      pwdErr.classList.remove("hidden");
      return;
    }
    if (newPwd !== confirmPwd) {
      pwdErr.textContent = "Xác nhận mật khẩu mới không khớp.";
      pwdErr.classList.remove("hidden");
      return;
    }

    const btn = document.getElementById("btn-submit-change-password");
    const oldHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Đang cập nhật...`;

    try {
      await changeCurrentUserPassword(currentPwd, newPwd);
      pwdModal.classList.add("hidden");
      pwdForm.reset();
      showToast("Đổi mật khẩu thành công!", "success");
    } catch (err) {
      pwdErr.textContent = mapAuthError(err);
      pwdErr.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  });

  // Modal Xuất Excel
  const exportModal = document.getElementById("export-excel-modal");
  document.getElementById("btn-close-export-modal")?.addEventListener("click", () => {
    exportModal.classList.add("hidden");
  });

  // Chọn nhanh kỳ xuất Excel: Ngày / Tuần / Tháng / Quý
  exportModal?.addEventListener("click", (e) => {
    const presetBtn = e.target.closest("[data-export-preset]");
    if (!presetBtn) return;
    const preset = presetBtn.dataset.exportPreset;
    const today = getTodayLocalISO();
    const [y, m, d] = today.split("-").map(Number);
    let from = today;
    let to = today;

    if (preset === "week") {
      const dt = new Date(y, m - 1, d);
      const day = dt.getDay(); // 0 = CN, 1 = T2 ... 6 = T7
      const diffToMonday = day === 0 ? -6 : 1 - day;
      from = addDaysISO(today, diffToMonday);
      to = addDaysISO(from, 6);
    } else if (preset === "month") {
      from = getFirstDayOfMonthISO(today);
      const lastDay = new Date(y, m, 0).getDate();
      to = `${String(y)}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    } else if (preset === "quarter") {
      const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
      const qEndMonth = qStartMonth + 2;
      const lastDay = new Date(y, qEndMonth, 0).getDate();
      from = `${String(y)}-${String(qStartMonth).padStart(2, "0")}-01`;
      to = `${String(y)}-${String(qEndMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    }

    document.getElementById("export-from-date").value = from;
    document.getElementById("export-to-date").value = to;
  });

  document.getElementById("export-excel-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fromDate = document.getElementById("export-from-date").value;
    const toDate = document.getElementById("export-to-date").value;
    const staffScope = document.getElementById("export-staff-scope")?.value || "ALL";
    if (!fromDate || !toDate || fromDate > toDate) {
      showToast("Khoảng ngày không hợp lệ (Từ ngày phải <= Đến ngày).", "warning");
      return;
    }
    if (!activeExportCallback) return;

    const btn = document.getElementById("btn-confirm-export-excel");
    const oldHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Đang tạo file Excel...`;

    try {
      await activeExportCallback(fromDate, toDate, staffScope);
      exportModal.classList.add("hidden");
      showToast("Đã tải xuống file BC_CV_HANG_NGAY_P_HSSV.xlsx!", "success");
    } catch (err) {
      console.error("Lỗi xuất Excel:", err);
      showToast("Xuất Excel thất bại: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  });

  // Thanh điều hướng Nhập công việc / Dashboard (Xem mọi người)
  document.getElementById("btn-nav-work")?.addEventListener("click", () => switchWorkspaceTab("work"));
  document.getElementById("btn-nav-dashboard")?.addEventListener("click", () => switchWorkspaceTab("dashboard"));

  // Mở modal chọn tên nhân sự
  document.getElementById("btn-header-switch-staff")?.addEventListener("click", openStaffPickerModal);
  document.getElementById("btn-open-staff-picker")?.addEventListener("click", openStaffPickerModal);
  document.getElementById("btn-user-open-staff-picker")?.addEventListener("click", openStaffPickerModal);
  document.getElementById("btn-close-staff-picker")?.addEventListener("click", closeStaffPickerModal);

  document.getElementById("btn-staff-picker-go-dashboard")?.addEventListener("click", async () => {
    closeStaffPickerModal();
    await switchWorkspaceTab("dashboard");
  });

  document.getElementById("staff-picker-search")?.addEventListener("input", (e) => {
    renderStaffPickerGrid(e.target.value);
  });

  document.getElementById("staff-picker-grid")?.addEventListener("click", async (e) => {
    const removeBtn = e.target.closest("[data-remove-staff]");
    if (removeBtn) {
      e.stopPropagation();
      const staffKey = removeBtn.dataset.removeStaff;
      const target = getStaffListCache().find((s) => s.staffKey === staffKey);
      if (!target) return;
      if (!window.confirm(`Xóa "${target.fullName}" khỏi danh sách chọn tên? (Báo cáo cũ vẫn được giữ lại)`)) {
        return;
      }
      try {
        const updatedList = await removeCustomStaffMember(staffKey);
        if (activeStaffMember?.staffKey === staffKey && updatedList.length > 0) {
          await handleActiveStaffSelected(updatedList[0]);
        } else {
          syncUserViewStaffOptions(activeStaffMember?.staffKey || "");
          renderStaffPickerGrid(document.getElementById("staff-picker-search")?.value || "");
        }
        refreshAdminStaffDirectory();
        showToast(`Đã xóa "${target.fullName}" khỏi danh sách.`, "info");
      } catch (err) {
        showToast("Không thể xóa nhân sự: " + err.message, "error");
      }
      return;
    }

    const cardBtn = e.target.closest("[data-staff-key]");
    if (!cardBtn) return;
    const key = cardBtn.dataset.staffKey;
    const selected = getStaffListCache().find((s) => s.staffKey === key);
    if (!selected) return;

    await handleActiveStaffSelected(selected, { closeModal: true });
    showToast(`Đang ghi nhận công việc cho: ${selected.fullName}`, "success", 2200);
  });

  document.getElementById("staff-picker-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById("staff-picker-new-name");
    const posSelect = document.getElementById("staff-picker-new-position");
    const addBtn = document.getElementById("btn-staff-picker-add");
    const fullName = nameInput?.value.trim() || "";
    const position = posSelect?.value || "Nhân Viên";

    if (!fullName) {
      showToast("Vui lòng nhập họ tên nhân sự mới.", "warning");
      return;
    }

    const oldText = addBtn.textContent;
    addBtn.disabled = true;
    addBtn.textContent = "Đang thêm...";

    try {
      const { member, existed } = await addStaffMember(fullName, position);
      nameInput.value = "";
      await handleActiveStaffSelected(member, { closeModal: true });
      refreshAdminStaffDirectory();
      showToast(
        existed
          ? `"${member.fullName}" đã có trong danh sách — đã chọn ngay.`
          : `Đã thêm "${member.fullName}" vào danh sách và chọn để nhập việc!`,
        "success"
      );
    } catch (err) {
      showToast("Thêm nhân sự thất bại: " + err.message, "error");
    } finally {
      addBtn.disabled = false;
      addBtn.textContent = oldText;
    }
  });
}

// Khởi chạy ứng dụng
setupModalsAndAuthEvents();

function showLoginErrorHtml(htmlMsg) {
  const box = document.getElementById("login-error-box");
  if (!box) return;
  box.innerHTML = htmlMsg;
  box.classList.remove("hidden");
}

subscribeAuthState(async (user) => {
  if (!user) {
    currentAuthUser = null;
    currentAuthProfile = null;
    currentIsLeader = false;
    currentIsSuperAdmin = false;
    currentIsShared = false;
    activeStaffMember = null;
    adminViewInitializedForSession = false;
    userViewInitializedForSession = false;
    closeStaffPickerModal();
    document.getElementById("change-password-modal")?.classList.add("hidden");
    const changePwdBtn = document.getElementById("btn-open-change-password");
    if (changePwdBtn) {
      changePwdBtn.classList.add("hidden");
      changePwdBtn.style.display = "none";
    }
    showScreen("login-screen");
    return;
  }

  showScreen("loading-screen");

  try {
    const profile = await fetchUserProfile(user);
    if (!profile) {
      const msg = `Tài khoản <strong>${escapeHtml(user.email || "")}</strong> (UID: <code>${escapeHtml(user.uid)}</code>) chưa có hồ sơ phân quyền trong Firestore (<code>users/${escapeHtml(user.uid)}</code>). Vui lòng liên hệ Lãnh đạo Phòng.`;
      showLoginErrorHtml(msg);
      showToast("Tài khoản chưa được cấp hồ sơ phân quyền trong Firestore.", "error", 6000);
      await logoutUser();
      showScreen("login-screen");
      return;
    }

    currentAuthUser = user;
    currentAuthProfile = profile;
    adminViewInitializedForSession = false;
    userViewInitializedForSession = false;

    // Cập nhật thông tin người dùng & chức vụ trên Header (chỉ Super Admin mới thấy badge role)
    const position = resolveUserPosition(profile);
    const isLeader = isLeaderProfile(profile);
    const isSuperAdmin =
      (user.email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
    const isShared =
      profile.role === "shared" ||
      Boolean(profile.isSharedAccount) ||
      (user.email || "").trim().toLowerCase() === SHARED_ACCOUNT_EMAIL.toLowerCase();

    currentIsLeader = isLeader;
    currentIsSuperAdmin = isSuperAdmin;
    currentIsShared = isShared;

    const displayName = profile.fullName || user.email;
    const roleClass = "px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-400 text-slate-900";

    document.getElementById("header-user-name").textContent = displayName;
    const roleBadge = document.getElementById("header-user-role");
    const mobileNameEl = document.getElementById("header-user-name-mobile");
    const mobileRoleEl = document.getElementById("header-user-role-mobile");

    if (mobileNameEl) mobileNameEl.textContent = displayName;

    if (isSuperAdmin) {
      roleBadge.textContent = "Super Admin";
      roleBadge.className = roleClass;
      roleBadge.style.display = "";
      if (mobileRoleEl) {
        mobileRoleEl.textContent = "Super Admin";
        mobileRoleEl.className = `${roleClass} shrink-0`;
        mobileRoleEl.style.display = "";
      }
    } else {
      roleBadge.className = "hidden";
      roleBadge.style.display = "none";
      if (mobileRoleEl) {
        mobileRoleEl.className = "hidden";
        mobileRoleEl.style.display = "none";
      }
    }

    // Chỉ cho phép tài khoản Quản trị (Admin) thấy và sử dụng nút Đổi mật khẩu
    const changePwdBtn = document.getElementById("btn-open-change-password");
    if (changePwdBtn) {
      if (isLeader) {
        changePwdBtn.classList.remove("hidden");
        changePwdBtn.style.display = "";
      } else {
        changePwdBtn.classList.add("hidden");
        changePwdBtn.style.display = "none";
      }
    }

    // Dùng cache danh sách nhân sự hiện có để mở giao diện tức thì, đồng thời tải mới nền từ Firestore
    const staffList = getStaffListCache();
    const canSwitchStaff = isShared || isLeader;

    const headerSwitchBtn = document.getElementById("btn-header-switch-staff");
    const wsIndicator = document.getElementById("workspace-staff-indicator");
    const userPickerBtn = document.getElementById("btn-user-open-staff-picker");

    if (canSwitchStaff) {
      headerSwitchBtn?.classList.remove("hidden");
      wsIndicator?.classList.remove("hidden");
      userPickerBtn?.classList.remove("hidden");

      const savedKey = getSavedActiveStaffKey();
      const matched = staffList.find((s) => s.staffKey === savedKey);
      activeStaffMember = matched || staffList[0] || null;
      updateStaffIndicators(activeStaffMember);
    } else {
      headerSwitchBtn?.classList.add("hidden");
      wsIndicator?.classList.add("hidden");
      userPickerBtn?.classList.add("hidden");

      const ownKey = getStaffKey(profile.fullName || user.email);
      const matched =
        staffList.find((s) => s.staffKey === ownKey) ||
        staffList.find((s) => s.fullName.trim().toLowerCase() === (profile.fullName || "").trim().toLowerCase());
      activeStaffMember = matched || {
        staffKey: ownKey,
        fullName: profile.fullName || user.email,
        sheetName: profile.sheetName || profile.fullName || "",
        position
      };
      updateStaffIndicators(activeStaffMember);
    }

    showScreen("app-shell");

    // Đồng bộ danh sách nhân sự nền (không chặn màn hình đăng nhập)
    loadStaffMembers()
      .then((freshList) => {
        if (canSwitchStaff) {
          const savedKey = getSavedActiveStaffKey();
          const freshMatch = freshList.find((s) => s.staffKey === savedKey);
          if (freshMatch && (!activeStaffMember || activeStaffMember.staffKey !== freshMatch.staffKey)) {
            activeStaffMember = freshMatch;
            updateStaffIndicators(freshMatch);
          }
          syncUserViewStaffOptions(activeStaffMember?.staffKey || "");
          renderStaffPickerGrid(document.getElementById("staff-picker-search")?.value || "");
        }
        refreshAdminStaffDirectory();
      })
      .catch(() => {});

    if (isLeader) {
      await switchWorkspaceTab("dashboard");
    } else {
      const workPromise = switchWorkspaceTab("work");
      // Nếu là tài khoản dùng chung và chưa từng chọn tên trên trình duyệt này, mở bảng chọn tên ngay
      if (isShared && !getSavedActiveStaffKey()) {
        openStaffPickerModal();
      }
      await workPromise;
    }
  } catch (err) {
    console.error("Lỗi xác thực hồ sơ:", err);
    const code = err?.code || "";
    let hint = "";
    if (code === "permission-denied" || (err?.message || "").toLowerCase().includes("permissions")) {
      hint = "Nguyên nhân: <strong>Firestore Security Rules</strong> chưa cho phép đọc/ghi collection <code>users</code>. Hãy vào Firebase Console → Firestore Database → Rules và dán nội dung file <code>firestore.rules</code> rồi nhấn Publish.";
    } else if (code === "unavailable" || (err?.message || "").toLowerCase().includes("offline")) {
      hint = "Nguyên nhân: Chưa khởi tạo <strong>Cloud Firestore Database</strong> trên Firebase Console (project <code>phonghssv-b35d8</code>) hoặc mất kết nối mạng.";
    } else {
      hint = "Vui lòng kiểm tra cấu hình Firestore Database và Rules trên Firebase Console.";
    }

    showLoginErrorHtml(
      `<div><strong>Không thể đọc thông tin tài khoản</strong> (${escapeHtml(user.email || "")})</div>` +
      `<div class="mt-1">${hint}</div>` +
      `<div class="mt-1 text-[11px] opacity-80">Mã lỗi: <code>${escapeHtml(code || "unknown")}</code> — ${escapeHtml(err?.message || "")}</div>`
    );
    showToast("Không thể đọc thông tin tài khoản: " + (err?.message || code), "error", 6000);
    await logoutUser();
    showScreen("login-screen");
  }
});
