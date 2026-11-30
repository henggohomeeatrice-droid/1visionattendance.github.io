    import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
    import { getAuth, signInAnonymously, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
    import {
      getFirestore,
      collection,
      doc,
      setDoc,
      updateDoc,
      onSnapshot,
      writeBatch
    } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

    // ==================== CLOUD CONFIG (Optional: Paste your own Firebase config here for GitHub Pages) ====================
    // If left empty on GitHub Pages, the app automatically falls back to browser localStorage until you paste your Firebase web config.
    const CUSTOM_FIREBASE_CONFIG = {
      apiKey: "AIzaSyDFt90PBeknN57sqLomAin4bD0kB999CuI",
      authDomain: "vision-bf7db.firebaseapp.com",
      projectId: "vision-bf7db",
      storageBucket: "vision-bf7db.firebasestorage.app",
      messagingSenderId: "353183653468",
      appId: "1:353183653468:web:5d93317129275e6a2ed099"
    };

    const SESSION_KEY = 'nexuscorp_active_session_v2';
    const LOCAL_FALLBACK_KEY = '1vision_attendance_cloud_cache_v1';

    const EMPLOYEE_DIRECTORY = {
      'THY LYHENG': { empId: 'ID-004', dept: 'Graphic Designer', role: 'Lead Graphic Designer' },
      'UN SOPANHA': { empId: 'ID-012', dept: 'Graphic Designer', role: 'Senior Graphic Designer' },
      'TANG SONHENG': { empId: 'ID-006', dept: 'Graphic Designer', role: 'Graphic Designer' },
      'SOKNEOUN META': { empId: 'D-015', dept: 'Graphic Designer', role: 'Graphic Designer' }
    };

    let currentSession = null;
    let pendingDeleteIds = [];
    let attendanceRecords = [];
    let selectedRecordIds = new Set();
    let selectedEntryDates = new Set();
    let attendanceDateCalendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    let selectedFilterDates = new Set();
    let isCloudConnected = false;
    let db = null;
    let auth = null;
    let currentUser = null;
    let appId = typeof __app_id !== 'undefined' ? __app_id : '1vision-attendance-prod';

    function getOffsetDate(daysOffset = 0) {
      const d = new Date();
      d.setDate(d.getDate() + daysOffset);
      return d.toISOString().split('T')[0];
    }

    function getDefaultRecords() {
      const today = getOffsetDate(0);
      const yesterday = getOffsetDate(-1);
      return [
        { id: 'seed-1', name: 'THY LYHENG', date: today, status: 'Present', reason: 'On-time studio arrival (08:50 AM)' },
        { id: 'seed-2', name: 'UN SOPANHA', date: today, status: 'Present', reason: 'Campaign key visual production' },
        { id: 'seed-3', name: 'TANG SONHENG', date: today, status: 'Present', reason: 'On-time studio arrival (08:55 AM)' },
        { id: 'seed-4', name: 'SOKNEOUN META', date: yesterday, status: 'Present', reason: 'Social media motion graphics' }
      ];
    }

    function setCloudStatus(connected, label, detail = '') {
      isCloudConnected = connected;
      const dot = document.getElementById('cloud-status-dot');
      const text = document.getElementById('cloud-status-text');
      const detailEl = document.getElementById('cloud-status-detail');
      if (!dot || !text) return;

      if (connected) {
        dot.className = 'w-2 h-2 rounded-full bg-emerald-400 shrink-0 mt-1';
        text.textContent = label || 'Live Cloud Sync Active';
        if (detailEl) detailEl.textContent = detail || 'Connected to Firebase Firestore';
      } else {
        dot.className = 'w-2 h-2 rounded-full bg-amber-300 shrink-0 mt-1';
        text.textContent = label || 'Local Device Storage Mode';
        if (detailEl) detailEl.textContent = detail;
      }
    }

    function getRecordsCollectionRef() {
      return collection(db, 'artifacts', appId, 'public', 'data', 'attendance_records');
    }

    async function initCloudDatabase() {
      let resolvedConfig = null;
      if (typeof __firebase_config !== 'undefined' && __firebase_config) {
        try {
          resolvedConfig = JSON.parse(__firebase_config);
        } catch (e) {
          resolvedConfig = null;
        }
      } else if (CUSTOM_FIREBASE_CONFIG && CUSTOM_FIREBASE_CONFIG.apiKey && CUSTOM_FIREBASE_CONFIG.projectId) {
        resolvedConfig = CUSTOM_FIREBASE_CONFIG;
      }

      if (!resolvedConfig) {
        loadLocalFallback();
        setCloudStatus(false, 'No Firebase Keys Found', 'Paste your 6 keys into CUSTOM_FIREBASE_CONFIG');
        return;
      }

      try {
        const app = initializeApp(resolvedConfig);
        auth = getAuth(app);
        db = getFirestore(app);

        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          const cred = await signInWithCustomToken(auth, __initial_auth_token);
          currentUser = cred.user;
        } else {
          const cred = await signInAnonymously(auth);
          currentUser = cred.user;
        }

        if (!currentUser) {
          throw new Error('Authentication did not return a user.');
        }

        // Real-time listener on public shared attendance collection
        onSnapshot(
          getRecordsCollectionRef(),
          (snapshot) => {
            const fetched = [];
            snapshot.forEach((docSnap) => {
              fetched.push({ id: docSnap.id, ...docSnap.data() });
            });
            attendanceRecords = fetched;
            localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(attendanceRecords));
            setCloudStatus(true, 'Live Cloud Sync Active', `Project: ${resolvedConfig.projectId}`);
            renderDashboard();
          },
          (error) => {
            console.error('Firestore listener error:', error);
            loadLocalFallback();
            const code = error?.code || 'permission-denied';
            setCloudStatus(false, 'Firestore Blocked', `Error: ${code} — Check Firestore Rules`);
            showToast(`Cloud Sync blocked (${code}). Check Firestore Rules.`, 'error');
          }
        );
      } catch (err) {
        console.error('Cloud init failed:', err);
        loadLocalFallback();
        const code = err?.code || err?.message || 'init-error';
        let hint = code;
        if (String(code).includes('unauthorized-domain')) {
          hint = `Add "${window.location.hostname}" to Firebase Auth > Settings > Authorized domains`;
        } else if (String(code).includes('operation-not-allowed') || String(code).includes('admin-restricted-operation')) {
          hint = 'Turn ON Anonymous sign-in in Firebase Auth > Sign-in method';
        }
        setCloudStatus(false, 'Cloud Connection Error', hint);
        showToast(`Cloud Error: ${hint}`, 'error');
      }
    }

    function loadLocalFallback() {
      try {
        const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
        if (raw) {
          attendanceRecords = JSON.parse(raw);
        } else {
          attendanceRecords = getDefaultRecords();
          localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(attendanceRecords));
        }
      } catch (e) {
        attendanceRecords = getDefaultRecords();
      }
      renderDashboard();
    }

    function saveLocalFallback() {
      try {
        localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(attendanceRecords));
      } catch (e) {
        // Ignore storage quota errors
      }
    }

    // ==================== TOAST NOTIFICATIONS ====================
    function showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      const toast = document.createElement('div');
      const isError = type === 'error';
      toast.className = `pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium transition-all transform translate-y-2 opacity-0 ${
        isError
          ? 'bg-rose-600 text-white border-rose-700'
          : 'bg-navy text-white border-navy-light'
      }`;

      toast.innerHTML = `
        <i data-lucide="${isError ? 'alert-circle' : 'check-circle-2'}" class="w-4 h-4 shrink-0 ${isError ? 'text-white' : 'text-orange-200'}"></i>
        <span class="flex-1">${escapeHtml(message)}</span>
      `;

      container.appendChild(toast);
      lucide.createIcons();

      requestAnimationFrame(() => {
        toast.classList.remove('translate-y-2', 'opacity-0');
      });

      setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => toast.remove(), 300);
      }, 3200);
    }

    // ==================== SESSION & LOGOUT ====================
    function logout() {
      try {
        localStorage.removeItem(SESSION_KEY);
      } catch (e) {
        // Ignore storage errors
      }

      const isIsolatedSandboxedFrame =
        window.location.protocol === 'about:' ||
        window.location.protocol === 'blob:' ||
        window.location.protocol === 'data:';

      if (isIsolatedSandboxedFrame) {
        showToast('Signed out! Open index.html to sign back in.');
        return;
      }

      // Build clean relative URL to index.html so it works on GitHub Pages subfolders & local servers
      try {
        const loginUrl = new URL('index.html', window.location.href).href;
        window.location.assign(loginUrl);
      } catch (e) {
        window.location.href = './index.html';
      }
    }

    // ==================== ROLE-BASED UI CONFIGURATION ====================
    function applyRoleUI() {
      if (!currentSession) return;

      const appView = document.getElementById('app-view');
      appView.style.display = 'flex';

      const isAdmin = currentSession.role === 'admin';
      const initials = currentSession.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

      document.getElementById('sidebar-avatar').textContent = initials;
      document.getElementById('sidebar-user-name').textContent = currentSession.name;
      document.getElementById('sidebar-user-role').textContent = isAdmin ? 'Admin Portal' : 'Employee Portal';

      const detectorText = document.getElementById('session-detector-text');
      if (detectorText) {
        const timeTag = currentSession.loggedInAt ? ` • ${currentSession.loggedInAt}` : '';
        detectorText.textContent = `Detected: ${currentSession.name}${timeTag}`;
      }

      const headerBadge = document.getElementById('header-role-badge');
      headerBadge.textContent = isAdmin ? 'Admin Access' : 'Employee Self-Service';
      headerBadge.className = isAdmin
        ? 'px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-navy/10 text-navy'
        : 'px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-accent/15 text-accent';

      const nameInput = document.getElementById('input-name');

      if (isAdmin) {
        document.getElementById('page-title').textContent = 'Admin Attendance Dashboard';
        document.getElementById('page-subtitle').textContent = 'Manage daily employee check-ins, absences, and formal compliance exports';
        document.getElementById('form-card-title').textContent = 'Log or Update Employee Attendance';
        document.getElementById('form-card-subtitle').textContent = 'Record attendance for any team member across your company';
        document.getElementById('table-title').textContent = 'Company-Wide Attendance Registry';
        document.getElementById('reset-demo-btn').classList.remove('hidden');

        nameInput.disabled = false;
        nameInput.value = '';
      } else {
        document.getElementById('page-title').textContent = 'Employee Attendance Portal';
        document.getElementById('page-subtitle').textContent = `Logged in as ${currentSession.name} • Self-service check-in & personal log`;
        document.getElementById('form-card-title').textContent = 'Daily Check-In / Mark Attendance';
        document.getElementById('form-card-subtitle').textContent = 'Submit your daily attendance status or log an absence reason';
        document.getElementById('table-title').textContent = 'My Personal Attendance History';
        document.getElementById('reset-demo-btn').classList.add('hidden');

        nameInput.value = currentSession.name;
        nameInput.disabled = true;
      }

      setAttendanceStatus('Absent');
      renderDashboard();
    }

    function setAttendanceStatus(status) {
      document.getElementById('input-status').value = status;
      const btnPresent = document.getElementById('status-btn-present');
      const btnAbsent = document.getElementById('status-btn-absent');
      const btnHoliday = document.getElementById('status-btn-holiday');
      const reasonInput = document.getElementById('input-reason');
      const badge = document.getElementById('reason-required-badge');

      const buttonBaseClass = 'py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition';
      btnPresent.className = `${buttonBaseClass} ${status === 'Present' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-emerald-600'} cursor-pointer`;
      btnAbsent.className = `${buttonBaseClass} ${status === 'Absent' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600 hover:text-rose-600'} cursor-pointer`;
      btnHoliday.className = `py-1.5 px-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-0.5 whitespace-nowrap transition ${status === 'Public Holiday' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-emerald-600'} cursor-pointer`;

      reasonInput.required = status === 'Absent';
      reasonInput.classList.toggle('border-rose-300', status === 'Absent');
      reasonInput.classList.toggle('bg-rose-50/30', status === 'Absent');
      if (status === 'Absent') {
        reasonInput.placeholder = 'Required: e.g. Sick leave, Family emergency, PTO...';
        badge.textContent = '(Required for Absence)';
        badge.className = 'text-rose-600 font-semibold';
      } else if (status === 'Public Holiday') {
        reasonInput.placeholder = 'Optional: e.g. Khmer New Year, Pchum Ben...';
        badge.textContent = '(Optional)';
        badge.className = 'text-slate-400 font-normal';
      } else {
        reasonInput.placeholder = 'Optional: e.g. On-time office check-in, Remote...';
        badge.textContent = '(Optional)';
        badge.className = 'text-slate-400 font-normal';
      }
      lucide.createIcons();
    }

    function renderSelectedAttendanceDates() {
      const container = document.getElementById('selected-attendance-dates');
      const toggleLabel = document.getElementById('attendance-date-toggle-label');
      toggleLabel.textContent = selectedEntryDates.size
        ? `Selected dates (${selectedEntryDates.size})`
        : 'Select dates';

      const dateChips = [...selectedEntryDates].sort().map((date) => {
        const chip = document.createElement('span');
        chip.className = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-orange-50 text-orange-800 text-xs font-medium border border-orange-200';

        const label = document.createElement('span');
        label.textContent = formatDisplayDate(date);

        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'font-bold leading-none hover:text-rose-700 cursor-pointer';
        removeButton.setAttribute('aria-label', `Remove ${formatDisplayDate(date)} attendance date`);
        removeButton.textContent = '×';
        removeButton.addEventListener('click', () => {
          selectedEntryDates.delete(date);
          renderSelectedAttendanceDates();
          if (!document.getElementById('attendance-date-modal').classList.contains('hidden')) {
            renderAttendanceDateCalendar();
          }
        });

        chip.append(label, removeButton);
        return chip;
      });

      container.replaceChildren(...dateChips);
      container.classList.toggle('hidden', selectedEntryDates.size === 0);
    }

    function renderAttendanceDateCalendar() {
      const monthLabel = document.getElementById('attendance-date-calendar-month');
      const daysContainer = document.getElementById('attendance-date-calendar-days');
      const year = attendanceDateCalendarMonth.getFullYear();
      const month = attendanceDateCalendarMonth.getMonth();
      const firstWeekday = new Date(year, month, 1).getDay();
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      monthLabel.textContent = attendanceDateCalendarMonth.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric'
      });
      daysContainer.replaceChildren();

      for (let i = 0; i < firstWeekday; i += 1) {
        const spacer = document.createElement('span');
        spacer.setAttribute('aria-hidden', 'true');
        daysContainer.appendChild(spacer);
      }

      for (let day = 1; day <= daysInMonth; day += 1) {
        const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const isSelected = selectedEntryDates.has(date);
        const dayButton = document.createElement('button');
        dayButton.type = 'button';
        dayButton.textContent = String(day);
        dayButton.className = isSelected
          ? 'h-9 w-full rounded-lg bg-orange-600 text-white text-sm font-semibold cursor-pointer'
          : 'h-9 w-full rounded-lg text-slate-700 text-sm hover:bg-orange-50 cursor-pointer';
        dayButton.setAttribute('aria-label', formatDisplayDate(date));
        dayButton.setAttribute('aria-pressed', String(isSelected));
        dayButton.addEventListener('click', () => {
          if (document.getElementById('edit-record-id').value) {
            selectedEntryDates.clear();
            selectedEntryDates.add(date);
          } else if (selectedEntryDates.has(date)) {
            selectedEntryDates.delete(date);
          } else {
            selectedEntryDates.add(date);
          }
          renderSelectedAttendanceDates();
          renderAttendanceDateCalendar();
        });
        daysContainer.appendChild(dayButton);
      }

      lucide.createIcons();
    }

    function openAttendanceDateModal() {
      const firstSelectedDate = [...selectedEntryDates].sort()[0];
      if (firstSelectedDate) {
        const [year, month] = firstSelectedDate.split('-').map(Number);
        attendanceDateCalendarMonth = new Date(year, month - 1, 1);
      }
      document.getElementById('attendance-date-modal-help').textContent =
        document.getElementById('edit-record-id').value
          ? 'Choose one date for this record.'
          : 'Choose multiple days. Each date saves as a separate record.';
      document.getElementById('attendance-date-modal').classList.remove('hidden');
      document.getElementById('attendance-date-toggle').setAttribute('aria-expanded', 'true');
      renderAttendanceDateCalendar();
      document.getElementById('attendance-date-modal-close').focus();
    }

    function toggleAttendanceDateModal() {
      const modal = document.getElementById('attendance-date-modal');
      if (modal.classList.contains('hidden')) {
        openAttendanceDateModal();
      } else {
        closeAttendanceDateModal();
      }
    }

    function closeAttendanceDateModal(restoreFocus = true) {
      const modal = document.getElementById('attendance-date-modal');
      const wasOpen = !modal.classList.contains('hidden');
      modal.classList.add('hidden');
      document.getElementById('attendance-date-toggle').setAttribute('aria-expanded', 'false');
      if (restoreFocus && wasOpen) document.getElementById('attendance-date-toggle').focus();
    }

    function changeAttendanceDateCalendarMonth(monthOffset) {
      attendanceDateCalendarMonth = new Date(
        attendanceDateCalendarMonth.getFullYear(),
        attendanceDateCalendarMonth.getMonth() + monthOffset,
        1
      );
      renderAttendanceDateCalendar();
    }

    function clearSelectedAttendanceDates() {
      selectedEntryDates.clear();
      renderSelectedAttendanceDates();
      if (!document.getElementById('attendance-date-modal').classList.contains('hidden')) {
        renderAttendanceDateCalendar();
      }
    }

    // ==================== CLOUD + FALLBACK CRUD OPERATIONS ====================
    document.getElementById('attendance-form').addEventListener('submit', async function (e) {
      e.preventDefault();

      const editId = document.getElementById('edit-record-id').value;
      const name = currentSession.role === 'employee'
        ? currentSession.name
        : document.getElementById('input-name').value.trim();
      const dates = editId
        ? [...selectedEntryDates].slice(0, 1)
        : [...selectedEntryDates].sort();
      const status = document.getElementById('input-status').value;
      let reason = document.getElementById('input-reason').value.trim();

      if (!name || dates.length === 0) {
        showToast('Employee name and at least one date are required.', 'error');
        if (dates.length === 0) openAttendanceDateModal();
        return;
      }
      if (!editId && dates.length > 500) {
        showToast('Choose 500 dates or fewer per save.', 'error');
        return;
      }

      if (status === 'Absent' && !reason) {
        showToast('Please provide a reason when marking status as Absent.', 'error');
        document.getElementById('input-reason').focus();
        return;
      }

      if (!reason && status === 'Present') {
        reason = 'Regular attendance logged';
      }
      if (!reason && status === 'Public Holiday') {
        reason = 'Public Holiday';
      }

      const submitBtn = document.getElementById('submit-record-btn');
      const submitLabel = document.getElementById('submit-btn-label');
      submitBtn.disabled = true;
      submitLabel.textContent = 'Saving...';

      try {
        if (isCloudConnected && db && currentUser) {
          if (editId) {
            const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'attendance_records', editId);
            await updateDoc(docRef, {
              name,
              date: dates[0],
              status,
              reason,
              updatedAt: new Date().toISOString()
            });
            showToast('Attendance record updated in cloud.');
            cancelEditMode();
          } else {
            const batch = writeBatch(db);
            const collectionRef = getRecordsCollectionRef();
            const createdAt = new Date().toISOString();
            dates.forEach((date) => {
              batch.set(doc(collectionRef), {
                name,
                date,
                status,
                reason,
                loggedBy: currentSession.name,
                createdAt
              });
            });
            await batch.commit();
            showToast(`Saved ${dates.length} attendance record${dates.length === 1 ? '' : 's'} for ${name} to shared cloud database.`);
            clearSelectedAttendanceDates();
            closeAttendanceDateModal(false);
            if (currentSession.role === 'admin') {
              document.getElementById('input-name').value = '';
            }
            document.getElementById('input-reason').value = '';
            setAttendanceStatus('Present');
          }
        } else {
          // Local storage fallback
          if (editId) {
            const idx = attendanceRecords.findIndex((r) => r.id === editId);
            if (idx !== -1) {
              attendanceRecords[idx] = { ...attendanceRecords[idx], name, date: dates[0], status, reason };
            }
            saveLocalFallback();
            showToast('Attendance record updated.');
            cancelEditMode();
          } else {
            const createdAt = new Date().toISOString();
            const idPrefix = Date.now();
            attendanceRecords.unshift(...dates.map((date, index) => ({
              id: `rec-${idPrefix}-${index}`,
              name,
              date,
              status,
              reason,
              createdAt
            })));
            saveLocalFallback();
            showToast(`Logged ${dates.length} attendance record${dates.length === 1 ? '' : 's'} for ${name}.`);
            clearSelectedAttendanceDates();
            closeAttendanceDateModal(false);
            if (currentSession.role === 'admin') {
              document.getElementById('input-name').value = '';
            }
            document.getElementById('input-reason').value = '';
            setAttendanceStatus('Present');
          }
          renderDashboard();
        }
      } catch (err) {
        console.error('Error saving record:', err);
        showToast('Failed to save record. Please try again.', 'error');
      } finally {
        submitBtn.disabled = false;
        submitLabel.textContent = document.getElementById('edit-record-id').value ? 'Update Record' : 'Save Record';
      }
    });

    function startEditRecord(id) {
      const rec = attendanceRecords.find((r) => r.id === id);
      if (!rec) return;

      document.getElementById('edit-record-id').value = rec.id;
      document.getElementById('input-name').value = rec.name;
      clearSelectedAttendanceDates();
      selectedEntryDates.add(rec.date);
      renderSelectedAttendanceDates();
      closeAttendanceDateModal(false);
      setAttendanceStatus(rec.status);
      document.getElementById('input-reason').value = rec.reason;

      document.getElementById('form-card-title').textContent = `Editing Record: ${rec.name}`;
      document.getElementById('submit-btn-label').textContent = 'Update Record';
      document.getElementById('cancel-edit-btn').classList.remove('hidden');

      document.getElementById('attendance-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function cancelEditMode() {
      document.getElementById('edit-record-id').value = '';
      clearSelectedAttendanceDates();
      closeAttendanceDateModal(false);
      setAttendanceStatus('Present');
      document.getElementById('input-reason').value = '';
      document.getElementById('cancel-edit-btn').classList.add('hidden');
      document.getElementById('submit-btn-label').textContent = 'Save Record';

      if (currentSession) {
        if (currentSession.role === 'admin') {
          document.getElementById('input-name').value = '';
          document.getElementById('form-card-title').textContent = 'Log or Update Employee Attendance';
        } else {
          document.getElementById('input-name').value = currentSession.name;
          document.getElementById('form-card-title').textContent = 'Daily Check-In / Mark Attendance';
        }
      }
    }

    function promptDeleteRecord(id) {
      const rec = attendanceRecords.find((r) => r.id === id);
      if (!rec) return;

      pendingDeleteIds = [id];
      document.getElementById('confirm-title').textContent = 'Delete Attendance Record?';
      document.getElementById('confirm-message').textContent =
        `Are you sure you want to delete ${rec.name}'s ${rec.status} record on ${formatDisplayDate(rec.date)}?`;
      document.getElementById('confirm-ok').textContent = 'Delete Record';
      document.getElementById('confirm-modal').classList.remove('hidden');
    }

    function getSelectedRecords() {
      if (!currentSession) return [];
      return attendanceRecords.filter((rec) =>
        selectedRecordIds.has(rec.id) &&
        (currentSession.role === 'admin' || (rec.name || '').toLowerCase() === currentSession.name.toLowerCase())
      );
    }

    function updateBulkDeleteControls(visibleRecords) {
      const selectedCount = getSelectedRecords().length;
      document.getElementById('selected-record-count').textContent = `${selectedCount} selected`;
      document.getElementById('delete-selected-records-btn').disabled = selectedCount === 0;

      const deleteAllButton = document.getElementById('delete-all-records-btn');
      const isAdmin = currentSession?.role === 'admin';
      deleteAllButton.classList.toggle('hidden', !isAdmin);
      deleteAllButton.disabled = attendanceRecords.length === 0;

      const selectAll = document.getElementById('select-all-records');
      const visibleSelectedCount = visibleRecords.filter((rec) => selectedRecordIds.has(rec.id)).length;
      selectAll.checked = visibleRecords.length > 0 && visibleSelectedCount === visibleRecords.length;
      selectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleRecords.length;
      selectAll.disabled = visibleRecords.length === 0;
    }

    function toggleAllVisibleRecords(checked) {
      getFilteredRecords().forEach((rec) => {
        if (checked) selectedRecordIds.add(rec.id);
        else selectedRecordIds.delete(rec.id);
      });
      renderDashboard();
    }

    function promptDeleteSelectedRecords() {
      const records = getSelectedRecords();
      if (records.length === 0) {
        showToast('Select at least one attendance record to delete.', 'error');
        return;
      }

      pendingDeleteIds = records.map((rec) => rec.id);
      document.getElementById('confirm-title').textContent = 'Delete Selected Records?';
      document.getElementById('confirm-message').textContent =
        `Delete ${records.length} selected attendance record${records.length === 1 ? '' : 's'}? This action cannot be undone.`;
      document.getElementById('confirm-ok').textContent = `Delete ${records.length} Record${records.length === 1 ? '' : 's'}`;
      document.getElementById('confirm-modal').classList.remove('hidden');
    }

    function promptDeleteAllRecords() {
      if (currentSession?.role !== 'admin') {
        showToast('Only an administrator can delete all attendance records.', 'error');
        return;
      }
      if (attendanceRecords.length === 0) {
        showToast('There are no attendance records to delete.', 'error');
        return;
      }

      pendingDeleteIds = attendanceRecords.map((rec) => rec.id);
      document.getElementById('confirm-title').textContent = 'Delete All Records?';
      document.getElementById('confirm-message').textContent =
        `Delete all ${pendingDeleteIds.length} attendance records, including records hidden by filters? This action cannot be undone.`;
      document.getElementById('confirm-ok').textContent = 'Delete All Records';
      document.getElementById('confirm-modal').classList.remove('hidden');
    }

    document.getElementById('confirm-cancel').addEventListener('click', () => {
      pendingDeleteIds = [];
      document.getElementById('confirm-title').textContent = 'Delete Attendance Record?';
      document.getElementById('confirm-ok').textContent = 'Delete Record';
      document.getElementById('confirm-modal').classList.add('hidden');
    });

    document.getElementById('confirm-ok').addEventListener('click', async () => {
      const targetIds = [...new Set(pendingDeleteIds)];
      if (targetIds.length === 0) return;

      pendingDeleteIds = [];
      document.getElementById('confirm-modal').classList.add('hidden');
      const confirmButton = document.getElementById('confirm-ok');
      confirmButton.disabled = true;

      try {
        if (isCloudConnected && db && currentUser) {
          for (let start = 0; start < targetIds.length; start += 500) {
            const batch = writeBatch(db);
            targetIds.slice(start, start + 500).forEach((id) => {
              batch.delete(doc(db, 'artifacts', appId, 'public', 'data', 'attendance_records', id));
            });
            await batch.commit();
          }
        } else {
          const targetIdSet = new Set(targetIds);
          attendanceRecords = attendanceRecords.filter((rec) => !targetIdSet.has(rec.id));
          saveLocalFallback();
        }

        const targetIdSet = new Set(targetIds);
        selectedRecordIds = new Set([...selectedRecordIds].filter((id) => !targetIdSet.has(id)));
        if (targetIdSet.has(document.getElementById('edit-record-id').value)) cancelEditMode();
        renderDashboard();
        showToast(targetIds.length === 1 ? 'Record deleted permanently.' : `${targetIds.length} records deleted permanently.`);
      } catch (err) {
        console.error('Bulk delete error:', err);
        showToast('Could not complete the delete. Some records may already have been deleted.', 'error');
      } finally {
        confirmButton.disabled = false;
        document.getElementById('confirm-title').textContent = 'Delete Attendance Record?';
        confirmButton.textContent = 'Delete Record';
      }
    });

    async function resetDemoData() {
      const defaults = getDefaultRecords();
      try {
        if (isCloudConnected && db && currentUser) {
          for (const item of defaults) {
            const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'attendance_records', item.id);
            await setDoc(docRef, {
              name: item.name,
              date: item.date,
              status: item.status,
              reason: item.reason,
              createdAt: new Date().toISOString()
            });
          }
          showToast('Sample 1Vision team records seeded to cloud.');
        } else {
          attendanceRecords = defaults;
          saveLocalFallback();
          renderDashboard();
          showToast('Sample company attendance records restored.');
        }
        clearFilters();
        cancelEditMode();
      } catch (err) {
        console.error('Seed error:', err);
        showToast('Unable to seed sample records.', 'error');
      }
    }

    // ==================== FILTERING & RENDERING ====================
    function renderSelectedDateFilters() {
      const container = document.getElementById('filter-selected-dates');
      const dateChips = [...selectedFilterDates].sort().map((date) => {
        const chip = document.createElement('span');
        chip.className = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-orange-50 text-orange-800 text-xs font-medium border border-orange-200';

        const label = document.createElement('span');
        label.textContent = formatDisplayDate(date);

        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'font-bold leading-none hover:text-rose-700 cursor-pointer';
        removeButton.setAttribute('aria-label', `Remove ${formatDisplayDate(date)} date filter`);
        removeButton.textContent = '×';
        removeButton.addEventListener('click', () => {
          selectedFilterDates.delete(date);
          renderSelectedDateFilters();
          renderDashboard();
        });

        chip.append(label, removeButton);
        return chip;
      });

      container.replaceChildren(...dateChips);
    }

    function addSelectedDateFilter() {
      const dateInput = document.getElementById('filter-date-multiple');
      const date = dateInput.value;
      if (!date) {
        showToast('Choose a date before adding it.', 'error');
        dateInput.focus();
        return;
      }
      if (selectedFilterDates.has(date)) {
        showToast('That date is already selected.', 'error');
        return;
      }

      selectedFilterDates.add(date);
      dateInput.value = '';
      renderSelectedDateFilters();
      renderDashboard();
    }

    function updateEmployeeFilterOptions(records) {
      const select = document.getElementById('filter-employee');
      const selectedEmployee = select.value;
      const employees = new Map();

      records.forEach((rec) => {
        const name = (rec.name || '').trim();
        const key = name.toLowerCase();
        if (key && !employees.has(key)) employees.set(key, name);
      });

      const options = [...employees.entries()]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([key, name]) => {
          const option = document.createElement('option');
          option.value = key;
          option.textContent = name;
          return option;
        });

      select.replaceChildren(new Option('All Employees', ''), ...options);
      if (employees.has(selectedEmployee)) select.value = selectedEmployee;
    }

    function getFilteredRecords() {
      const isAdmin = currentSession && currentSession.role === 'admin';
      const scoped = isAdmin
        ? attendanceRecords
        : attendanceRecords.filter((r) => (r.name || '').toLowerCase() === currentSession.name.toLowerCase());

      const searchVal = document.getElementById('filter-search').value.trim().toLowerCase();
      const employeeVal = document.getElementById('filter-employee').value;
      const statusVal = document.getElementById('filter-status').value;
      const fromDate = document.getElementById('filter-date-from').value;
      const toDate = document.getElementById('filter-date-to').value;
      const selectedDates = selectedFilterDates;

      return scoped
        .filter((rec) => {
          const matchesSearch =
            !searchVal ||
            (rec.name || '').toLowerCase().includes(searchVal) ||
            (rec.reason && rec.reason.toLowerCase().includes(searchVal));
          const matchesEmployee = !employeeVal || (rec.name || '').trim().toLowerCase() === employeeVal;
          const matchesStatus = statusVal === 'ALL' || rec.status === statusVal;
          const matchesFrom = !fromDate || rec.date >= fromDate;
          const matchesTo = !toDate || rec.date <= toDate;
          const matchesSelectedDate = selectedDates.size === 0 || selectedDates.has(rec.date);
          return matchesSearch && matchesEmployee && matchesStatus && matchesFrom && matchesTo && matchesSelectedDate;
        })
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }

    function clearFilters() {
      document.getElementById('filter-search').value = '';
      document.getElementById('filter-employee').value = '';
      document.getElementById('filter-status').value = 'ALL';
      document.getElementById('filter-date-from').value = '';
      document.getElementById('filter-date-to').value = '';
      document.getElementById('filter-date-multiple').value = '';
      selectedFilterDates.clear();
      renderSelectedDateFilters();
      renderDashboard();
    }

    function sortRecordsByEmployee(records) {
      return [...records].sort((a, b) =>
        (a.name || '').trim().toLowerCase().localeCompare((b.name || '').trim().toLowerCase()) ||
        (b.date || '').localeCompare(a.date || ''),
      );
    }

    function renderDashboard() {
      if (!currentSession) return;

      const isAdmin = currentSession.role === 'admin';
      const roleScopedRecords = isAdmin
        ? attendanceRecords
        : attendanceRecords.filter((r) => (r.name || '').toLowerCase() === currentSession.name.toLowerCase());

      updateEmployeeFilterOptions(roleScopedRecords);
      const filtered = getFilteredRecords();
      const recordIds = new Set(attendanceRecords.map((rec) => rec.id));
      selectedRecordIds = new Set([...selectedRecordIds].filter((id) => recordIds.has(id)));

      const presentCount = filtered.filter((r) => r.status === 'Present').length;
      const absentCount = filtered.filter((r) => r.status === 'Absent').length;
      const attendanceDays = filtered.filter((r) => r.status !== 'Public Holiday').length;
      const totalLogs = filtered.length;
      const rate = attendanceDays > 0 ? Math.round((presentCount / attendanceDays) * 100) : 0;

      if (isAdmin) {
        const uniqueStaff = new Set(filtered.map((r) => r.name)).size;
        document.getElementById('kpi-1-label').textContent = 'Active Staff';
        document.getElementById('kpi-1-value').textContent = uniqueStaff;
        document.getElementById('kpi-1-sub').textContent = `${totalLogs} filtered log entries`;
      } else {
        document.getElementById('kpi-1-label').textContent = 'My Total Logs';
        document.getElementById('kpi-1-value').textContent = totalLogs;
        document.getElementById('kpi-1-sub').textContent = 'Filtered workdays';
      }

      document.getElementById('kpi-2-value').textContent = presentCount;
      document.getElementById('kpi-3-value').textContent = absentCount;
      document.getElementById('kpi-4-value').textContent = `${rate}%`;
      document.getElementById('kpi-4-sub').textContent = 'Excludes public holidays';

      const tbody = document.getElementById('attendance-tbody');
      const emptyState = document.getElementById('empty-state');

      document.getElementById('record-count-label').textContent =
        `Showing ${filtered.length} of ${roleScopedRecords.length} record${roleScopedRecords.length === 1 ? '' : 's'}`;

      if (filtered.length === 0) {
        tbody.innerHTML = '';
        emptyState.classList.remove('hidden');
      } else {
        emptyState.classList.add('hidden');
        const groupedRecords = sortRecordsByEmployee(filtered);
        const groupCounts = new Map();
        groupedRecords.forEach((rec) => {
          const key = (rec.name || '').trim().toLowerCase();
          groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
        });
        let previousEmployee = null;
        tbody.innerHTML = groupedRecords
          .map((rec) => {
            const isPresent = rec.status === 'Present';
            const isPublicHoliday = rec.status === 'Public Holiday';
            const badgeClass = isPresent || isPublicHoliday
              ? 'badge-present bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'badge-absent bg-rose-50 text-rose-700 border-rose-200';
            const dotClass = isPresent || isPublicHoliday ? 'bg-emerald-500' : 'bg-rose-500';
            const employeeKey = (rec.name || '').trim().toLowerCase();
            const groupHeading = employeeKey !== previousEmployee
              ? `
                <tr class="bg-slate-50 border-y border-slate-200">
                  <th colspan="6" scope="rowgroup" class="py-2.5 px-6 text-xs font-bold uppercase tracking-wide text-slate-600">
                    ${escapeHtml(rec.name || 'Unknown Employee')}
                    <span class="ml-1 font-medium normal-case tracking-normal text-slate-400">${groupCounts.get(employeeKey)} ${groupCounts.get(employeeKey) === 1 ? 'record' : 'records'}</span>
                  </th>
                </tr>
              `
              : '';
            previousEmployee = employeeKey;

            return `
              ${groupHeading}
              <tr class="hover:bg-slate-50/90 transition">
                <td class="no-print py-3.5 px-4 text-center">
                  <input
                    type="checkbox"
                    class="record-selection-checkbox w-4 h-4 accent-rose-600 cursor-pointer"
                    data-record-id="${escapeHtml(rec.id)}"
                    aria-label="Select ${escapeHtml(rec.name)}'s record on ${escapeHtml(formatDisplayDate(rec.date))}"
                    ${selectedRecordIds.has(rec.id) ? 'checked' : ''}
                  />
                </td>
                <td class="py-3.5 px-6 font-semibold text-slate-900 whitespace-nowrap">
                  <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-full bg-navy/10 text-navy font-bold text-xs flex items-center justify-center shrink-0 no-print">
                      ${escapeHtml(getInitials(rec.name))}
                    </div>
                    <span>${escapeHtml(rec.name)}</span>
                  </div>
                </td>
                <td class="py-3.5 px-6 text-slate-600 whitespace-nowrap font-medium">
                  ${escapeHtml(formatDisplayDate(rec.date))}
                </td>
                <td class="py-3.5 px-6 whitespace-nowrap">
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${badgeClass}">
                    <span class="w-1.5 h-1.5 rounded-full ${dotClass}"></span>
                    ${escapeHtml(rec.status)}
                  </span>
                </td>
                <td class="py-3.5 px-6 text-slate-600 max-w-md">
                  ${escapeHtml(rec.reason || '—')}
                </td>
                <td class="no-print py-3.5 px-6 text-right whitespace-nowrap">
                  <div class="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onclick="startEditRecord('${rec.id}')"
                      title="Edit Record"
                      class="p-2 rounded-lg text-slate-500 hover:text-navy hover:bg-slate-100 transition cursor-pointer"
                    >
                      <i data-lucide="pencil" class="w-4 h-4"></i>
                    </button>
                    <button
                      type="button"
                      onclick="promptDeleteRecord('${rec.id}')"
                      title="Delete Record"
                      class="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                    >
                      <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('');
      }

      tbody.querySelectorAll('.record-selection-checkbox').forEach((checkbox) => {
        checkbox.addEventListener('change', () => {
          const id = checkbox.dataset.recordId;
          if (checkbox.checked) selectedRecordIds.add(id);
          else selectedRecordIds.delete(id);
          updateBulkDeleteControls(filtered);
        });
      });
      updateBulkDeleteControls(filtered);
      lucide.createIcons();
    }

    // ==================== EXECUTIVE A4 PDF TEMPLATE & EXPORT ENGINE ====================
    function buildExecutivePdfDocumentHTML() {
      const records = getFilteredRecords();
      const presentCount = records.filter((r) => r.status === 'Present').length;
      const absentCount = records.filter((r) => r.status === 'Absent').length;
      const totalCount = records.length;
      const attendanceDays = records.filter((r) => r.status !== 'Public Holiday').length;
      const publicHolidayCount = records.filter((r) => r.status === 'Public Holiday').length;
      const attendanceRate = attendanceDays > 0 ? ((presentCount / attendanceDays) * 100).toFixed(1) : '0.0';

      const now = new Date();
      const generatedDateStr = now.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
      const generatedTimeStr = now.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit'
      });

      const randomRef = Math.floor(1000 + Math.random() * 9000);
      const docRefId = `REF-ATT-${now.getFullYear()}-${randomRef}`;

      const searchVal = document.getElementById('filter-search').value.trim();
      const statusFilter = document.getElementById('filter-status').value;
      const fromDate = document.getElementById('filter-date-from').value;
      const toDate = document.getElementById('filter-date-to').value;
      const selectedDates = [...selectedFilterDates].sort();

      let periodText = 'All Recorded Dates';
      if (fromDate || toDate) {
        if (fromDate && toDate) {
          periodText = `${formatDisplayDate(fromDate)} — ${formatDisplayDate(toDate)}`;
        } else if (fromDate) {
          periodText = `From ${formatDisplayDate(fromDate)}`;
        } else {
          periodText = `Through ${formatDisplayDate(toDate)}`;
        }
      } else if (records.length > 0) {
        const oldest = records[records.length - 1].date;
        const newest = records[0].date;
        periodText = oldest === newest
          ? formatDisplayDate(newest)
          : `${formatDisplayDate(oldest)} — ${formatDisplayDate(newest)}`;
      }

      if (selectedDates.length > 0) {
        const selectedDateText = selectedDates.map(formatDisplayDate).join(', ');
        periodText = periodText === 'All Recorded Dates'
          ? `Selected: ${selectedDateText}`
          : `${periodText}; Selected: ${selectedDateText}`;
      }

      const scopeDetails = [];
      if (currentSession.role === 'employee') scopeDetails.push(`Employee: ${currentSession.name}`);
      const selectedEmployee = document.getElementById('filter-employee').selectedOptions[0]?.textContent;
      if (currentSession.role !== 'employee' && document.getElementById('filter-employee').value && selectedEmployee) {
        scopeDetails.push(`Employee: ${selectedEmployee}`);
      }
      if (statusFilter !== 'ALL') scopeDetails.push(`Status: ${statusFilter}`);
      if (searchVal) scopeDetails.push(`Query: "${searchVal}"`);
      const scopeLabel = scopeDetails.length > 0 ? scopeDetails.join(' • ') : 'Company-Wide Master Registry';

      const groupedRecords = sortRecordsByEmployee(records);
      const groupCounts = new Map();
      groupedRecords.forEach((rec) => {
        const key = (rec.name || '').trim().toLowerCase();
        groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
      });
      let previousEmployee = null;
      const rowsHtml = groupedRecords.length > 0
        ? groupedRecords
            .map((rec, idx) => {
              const meta = EMPLOYEE_DIRECTORY[rec.name] || { empId: `1V-${105 + idx}`, dept: 'Creative Studio' };
              const isPresent = rec.status === 'Present';
              const isPublicHoliday = rec.status === 'Public Holiday';
              const employeeKey = (rec.name || '').trim().toLowerCase();
              const groupHeading = employeeKey !== previousEmployee
                ? `
                  <tr style="background-color: #f1f5f9; border-bottom: 1px solid #cbd5e1; page-break-inside: avoid;">
                    <th colspan="5" scope="rowgroup" style="padding: 9px 12px; text-align: left; font-size: 11px; color: #334155; text-transform: uppercase; letter-spacing: 0.04em;">
                      ${escapeHtml(rec.name || 'Unknown Employee')}
                      <span style="margin-left: 6px; font-size: 10px; font-weight: 500; color: #64748b; text-transform: none; letter-spacing: normal;">${groupCounts.get(employeeKey)} ${groupCounts.get(employeeKey) === 1 ? 'record' : 'records'}</span>
                    </th>
                  </tr>
                `
                : '';
              previousEmployee = employeeKey;
              const rowBg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';
              const pillBg = isPresent || isPublicHoliday ? '#ecfdf5' : '#fef2f2';
              const pillColor = isPresent || isPublicHoliday ? '#059669' : '#dc2626';
              const pillBorder = isPresent || isPublicHoliday ? '#a7f3d0' : '#fecaca';

              return `
                ${groupHeading}
                <tr style="background-color: ${rowBg}; border-bottom: 1px solid #e2e8f0;">
                  <td style="padding: 10px 12px; font-size: 11px; color: #64748b; font-weight: 600;">${idx + 1}</td>
                  <td style="padding: 10px 12px;">
                    <div style="font-size: 12px; font-weight: 700; color: #0f172a;">${escapeHtml(rec.name)}</div>
                    <div style="font-size: 10px; color: #64748b; margin-top: 1px;">${escapeHtml(meta.empId)} • ${escapeHtml(meta.dept)}</div>
                  </td>
                  <td style="padding: 10px 12px; font-size: 11.5px; color: #334155; font-weight: 500; white-space: nowrap;">
                    ${escapeHtml(formatDisplayDate(rec.date))}
                  </td>
                  <td style="padding: 10px 12px; white-space: nowrap;">
                    <span style="display: inline-block; padding: 3px 9px; border-radius: 9999px; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; background-color: ${pillBg}; color: ${pillColor}; border: 1px solid ${pillBorder};">
                      ${escapeHtml(rec.status).toUpperCase()}
                    </span>
                  </td>
                  <td style="padding: 10px 12px; font-size: 11.5px; color: #334155; line-height: 1.4;">
                    ${escapeHtml(rec.reason || '—')}
                  </td>
                </tr>
              `;
            })
            .join('')
        : `
          <tr>
            <td colspan="5" style="padding: 28px; text-align: center; color: #64748b; font-size: 12px;">
              No attendance records match the current filter criteria.
            </td>
          </tr>
        `;

      return `
        <div id="pdf-export-target" class="pdf-a4-sheet" style="padding: 36px 40px;">
          <div>
            <!-- Top Accent Bar -->
            <div style="height: 6px; width: 100%; background: linear-gradient(90deg, #9b2416 0%, #e45d14 55%, #f59442 100%); border-radius: 3px; margin-bottom: 22px;"></div>

            <!-- Executive Header Banner -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 18px; border-bottom: 1.5px solid #cbd5e1;">
              <div>
                <img src="img/logo.jpeg" alt="1Vision Media" width="150" height="10" style="margin: auto; margin-top: -22px; margin-left: -4px;" />
                <div style="font-size: 10px; font-weight: 700; color: #c24914; letter-spacing: 0.1em; text-transform: uppercase; margin-top: 2px;">1Vision Attendance Record</div>
                <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Phnom Penh, Cambodia </div>
              </div>

              <div style="text-align: right;">
                <div style="display: inline-block; background-color: #c24914; color: #ffffff; font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 4px; text-transform: uppercase;">
                  Official Compliance Record
                </div>
                <div style="font-size: 11px; font-weight: 700; color: #0f172a; margin-top: 6px;">${docRefId}</div>
                <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Issued: ${generatedDateStr} at ${generatedTimeStr}</div>
              </div>
            </div>

            <!-- Document Title & Metadata Strip -->
            <div style="margin-top: 18px; margin-bottom: 18px; background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #f58200; border-radius: 6px; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; gap: 16px;">
              <div>
                <h1 style="font-size: 15px; font-weight: 800; color: #9b2416; letter-spacing: 0.01em; margin: 0;">
                  OFFICIAL ATTENDANCE &amp; COMPLIANCE REPORT
                </h1>
                <p style="font-size: 11px; color: #475569; margin: 3px 0 0 0;">
                  <strong>Scope:</strong> ${escapeHtml(scopeLabel)}
                </p>
              </div>
              <div style="text-align: right; shrink-0;">
                <div style="font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">Reporting Period</div>
                <div style="font-size: 11.5px; font-weight: 700; color: #0f172a; margin-top: 2px;">${escapeHtml(periodText)}</div>
              </div>
            </div>

            <!-- Executive KPI Summary Strip (4 Cards) -->
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px;">
              <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 11px 14px; background: #ffffff;">
                <div style="font-size: 9.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Total Records</div>
                <div style="font-size: 20px; font-weight: 800; color: #c24914; margin-top: 3px;">${totalCount}</div>
                <div style="font-size: 9.5px; color: #64748b; margin-top: 1px;">${publicHolidayCount} public holidays</div>
              </div>

              <div style="border: 1px solid #a7f3d0; border-radius: 8px; padding: 11px 14px; background: #f0fdf4;">
                <div style="font-size: 9.5px; font-weight: 700; color: #047857; text-transform: uppercase; letter-spacing: 0.05em;">Present Count</div>
                <div style="font-size: 20px; font-weight: 800; color: #059669; margin-top: 3px;">${presentCount}</div>
                <div style="font-size: 9.5px; color: #065f46; margin-top: 1px;">Verified active days</div>
              </div>

              <div style="border: 1px solid #fecaca; border-radius: 8px; padding: 11px 14px; background: #fef2f2;">
                <div style="font-size: 9.5px; font-weight: 700; color: #b91c1c; text-transform: uppercase; letter-spacing: 0.05em;">Absent Count</div>
                <div style="font-size: 20px; font-weight: 800; color: #dc2626; margin-top: 3px;">${absentCount}</div>
                <div style="font-size: 9.5px; color: #991b1b; margin-top: 1px;">Logged leave / absence</div>
              </div>

              <div style="border: 1px solid #fed7aa; border-radius: 8px; padding: 11px 14px; background: #fff7ed;">
                <div style="font-size: 9.5px; font-weight: 700; color: #c2410c; text-transform: uppercase; letter-spacing: 0.05em;">Attendance Rate</div>
                <div style="font-size: 20px; font-weight: 800; color: #f58200; margin-top: 3px;">${attendanceRate}%</div>
                <div style="font-size: 9.5px; color: #9a3412; margin-top: 1px;">Workdays only</div>
              </div>
            </div>

            <!-- Structured Attendance Data Table -->
            <div style="border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
              <table class="pdf-table">
                <thead>
                  <tr style="background-color: #c24914; color: #ffffff;">
                    <th style="padding: 10px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; width: 36px;">#</th>
                    <th style="padding: 10px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">Employee &amp; Department</th>
                    <th style="padding: 10px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">Date</th>
                    <th style="padding: 10px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">Status</th>
                    <th style="padding: 10px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">Reason / Official Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Footer & Authorization Signature Block -->
          <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #cbd5e1;">
            <p style="font-size: 10px; color: #475569; margin: 0 0 22px 0; line-height: 1.45;">
              <strong>Created by TANG SONHENG</strong> This document certifies that the attendance logs listed above accurately reflect official timekeeping and absence submissions recorded in the 1Vision Attendance Record portal as of ${generatedDateStr}.
            </p>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-bottom: 18px;">
              
            </div>

            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 9.5px; color: #94a3b8; padding-top: 10px; border-top: 1px dashed #e2e8f0;">
              <span>${docRefId} • Generated via 1Vision Attendance Record</span>
            </div>
          </div>
        </div>
      `;
    }

    function openPdfPreview() {
      const mount = document.getElementById('pdf-preview-mount');
      mount.innerHTML = buildExecutivePdfDocumentHTML();
      document.getElementById('pdf-preview-modal').classList.remove('hidden');
      fitPdfPreview();
      lucide.createIcons();
    }

    function fitPdfPreview() {
      const modal = document.getElementById('pdf-preview-modal');
      if (modal.classList.contains('hidden')) return;

      const mount = document.getElementById('pdf-preview-mount');
      const sheet = mount.querySelector('.pdf-a4-sheet');
      if (!sheet) return;

      const viewport = mount.parentElement;
      const viewportStyles = window.getComputedStyle(viewport);
      const horizontalPadding =
        Number.parseFloat(viewportStyles.paddingLeft) + Number.parseFloat(viewportStyles.paddingRight);
      const availableWidth = viewport.clientWidth - horizontalPadding;
      const pageWidth = Number.parseFloat(window.getComputedStyle(sheet).width);
      if (availableWidth <= 0 || pageWidth <= 0) return;

      mount.style.zoom = String(Math.min(1, availableWidth / pageWidth));
    }

    function closePdfPreview() {
      document.getElementById('pdf-preview-modal').classList.add('hidden');
    }

    async function downloadProfessionalPDF() {
      const records = getFilteredRecords();
      if (records.length === 0) {
        showToast('No attendance records available to export.', 'error');
        return;
      }

      const btn = document.getElementById('btn-export-pdf');
      const btnLabel = document.getElementById('btn-export-pdf-label');
      const originalText = btnLabel.textContent;

      btn.disabled = true;
      btnLabel.textContent = 'Generating PDF...';

      try {
        const offscreenHost = document.getElementById('pdf-offscreen-host');
        offscreenHost.innerHTML = buildExecutivePdfDocumentHTML();
        const element = offscreenHost.querySelector('#pdf-export-target');

        const todayStr = getOffsetDate(0);
        const fileName = `1Vision-Attendance-Record-${todayStr}.pdf`;

        const opt = {
          margin: [6, 0, 6, 0],
          filename: fileName,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: {
            scale: 2,
            useCORS: true,
            letterRendering: true,
            backgroundColor: '#ffffff',
            scrollX: 0,
            scrollY: 0,
            windowWidth: element.scrollWidth,
            windowHeight: element.scrollHeight,
            onclone: (clonedDocument) => {
              const clonedHost = clonedDocument.getElementById('pdf-offscreen-host');
              if (!clonedHost) return;
              clonedHost.style.left = '0';
              clonedHost.style.top = '0';
            }
          },
          jsPDF: {
            unit: 'mm',
            format: 'a4',
            orientation: 'portrait'
          },
          pagebreak: { mode: ['css', 'legacy'], avoid: ['tr'] }
        };

        await html2pdf().set(opt).from(element).save();
        offscreenHost.innerHTML = '';
        showToast(`Downloaded ${fileName}`);
      } catch (err) {
        console.error('PDF generation failed:', err);
        showToast('PDF export encountered an error. Opening print fallback.', 'error');
        openPdfPreview();
      } finally {
        btn.disabled = false;
        btnLabel.textContent = originalText;
      }
    }

    function exportCSV() {
      const records = getFilteredRecords();
      if (records.length === 0) {
        showToast('No records available to export.', 'error');
        return;
      }

      const headers = ['Employee Name', 'Date', 'Status', 'Reason / Remarks'];
      const rows = sortRecordsByEmployee(records).map((r) => [
        `"${(r.name || '').replace(/"/g, '""')}"`,
        `"${r.date}"`,
        `"${r.status}"`,
        `"${(r.reason || '').replace(/"/g, '""')}"`
      ]);

      const csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);

      const link = document.createElement('a');
      const todayStr = getOffsetDate(0);
      link.setAttribute('href', url);
      link.setAttribute('download', `1Vision_Attendance_Record_${todayStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showToast(`Exported ${records.length} record(s) to CSV.`);
    }

    // ==================== UTILITIES ====================
    function formatDisplayDate(isoDate) {
      if (!isoDate) return '—';
      const [y, m, d] = isoDate.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }

    function getInitials(name) {
      return (name || 'U')
        .split(' ')
        .map((part) => part[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();
    }

    function escapeHtml(str) {
      const div = document.createElement('div');
      div.textContent = str ?? '';
      return div.innerHTML;
    }

    function toggleMobileMenu() {
      const menu = document.getElementById('primary-navigation');
      const button = document.getElementById('mobile-menu-toggle');
      const isExpanded = button.getAttribute('aria-expanded') === 'true';

      menu.classList.toggle('hidden', isExpanded);
      button.setAttribute('aria-expanded', String(!isExpanded));
    }

    function closeMobileMenu() {
      document.getElementById('primary-navigation').classList.add('hidden');
      document.getElementById('mobile-menu-toggle').setAttribute('aria-expanded', 'false');
    }

    // Expose functions globally for inline HTML event handlers
    window.logout = logout;
    window.setAttendanceStatus = setAttendanceStatus;
    window.startEditRecord = startEditRecord;
    window.cancelEditMode = cancelEditMode;
    window.promptDeleteRecord = promptDeleteRecord;
    window.promptDeleteSelectedRecords = promptDeleteSelectedRecords;
    window.promptDeleteAllRecords = promptDeleteAllRecords;
    window.toggleAllVisibleRecords = toggleAllVisibleRecords;
    window.resetDemoData = resetDemoData;
    window.renderDashboard = renderDashboard;
    window.clearFilters = clearFilters;
    window.addSelectedDateFilter = addSelectedDateFilter;
    window.toggleAttendanceDateModal = toggleAttendanceDateModal;
    window.closeAttendanceDateModal = closeAttendanceDateModal;
    window.changeAttendanceDateCalendarMonth = changeAttendanceDateCalendarMonth;
    window.clearSelectedAttendanceDates = clearSelectedAttendanceDates;
    window.openPdfPreview = openPdfPreview;
    window.closePdfPreview = closePdfPreview;
    window.downloadProfessionalPDF = downloadProfessionalPDF;
    window.exportCSV = exportCSV;

    // ==================== INITIALIZATION ====================
    window.addEventListener('DOMContentLoaded', async () => {
      lucide.createIcons();
      window.addEventListener('resize', fitPdfPreview);

      const attendanceDateModal = document.getElementById('attendance-date-modal');
      attendanceDateModal.addEventListener('click', (event) => {
        if (event.target === event.currentTarget) closeAttendanceDateModal();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !attendanceDateModal.classList.contains('hidden')) {
          closeAttendanceDateModal();
        }
      });

      document.getElementById('mobile-menu-toggle').addEventListener('click', toggleMobileMenu);
      document.getElementById('primary-navigation').addEventListener('click', (event) => {
        if (window.matchMedia('(max-width: 1023px)').matches && event.target.closest('a, button')) {
          closeMobileMenu();
        }
      });

      try {
        const savedRaw = localStorage.getItem(SESSION_KEY);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw);
          if (parsed && parsed.role && parsed.name) {
            currentSession = parsed;
            applyRoleUI();
            await initCloudDatabase();
            return;
          }
        }

        const isIsolatedSandboxedFrame =
          window.location.protocol === 'about:' ||
          window.location.protocol === 'blob:' ||
          window.location.protocol === 'data:';

        if (isIsolatedSandboxedFrame) {
          currentSession = { role: 'admin', name: 'HR Administrator', loggedInAt: 'Preview' };
          applyRoleUI();
          await initCloudDatabase();
        } else {
          window.location.replace('index.html');
        }
      } catch (e) {
        window.location.replace('index.html');
      }
    });
