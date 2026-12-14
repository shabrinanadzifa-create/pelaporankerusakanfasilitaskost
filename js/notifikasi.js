
/* =====================================
   NOTIFIKASI INDAH KOST
===================================== */

window.allNotifications = [];

/* MENGAMBIL NOTIFIKASI */
async function loadNotifications() {
    if (!window.currentUser) return;

    const { data, error } = await window.supabaseClient
        .from("notifications")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        console.error("Gagal mengambil notifikasi:", error);
        return;
    }

    window.allNotifications = data || [];
    renderNotificationCount();
}

/* JUMLAH NOTIFIKASI BELUM DIBACA */
function renderNotificationCount() {
    const countElement = document.getElementById("notificationCount");
    if (!countElement) return;

    const unread = window.allNotifications.filter(
        item => !item.is_read
    ).length;

    countElement.textContent = unread > 99 ? "99+" : unread;
    countElement.hidden = unread === 0;
}

/* MENAMPILKAN PANEL NOTIFIKASI */
function renderNotificationPanel() {
    let panel = document.getElementById("notificationPanel");

    if (panel) {
        panel.remove();
        return;
    }

    panel = document.createElement("div");
    panel.id = "notificationPanel";
    panel.className = "notification-panel";

    const notifications = window.allNotifications;

    panel.innerHTML = `
        <div class="notification-header">
            <h3>Notifikasi</h3>
            <span>${notifications.filter(n => !n.is_read).length} belum dibaca</span>
        </div>

        <div class="notification-list">
            ${
                notifications.length
                ? notifications.map(item => `
                    <button
                        type="button"
                        class="notification-item ${item.is_read ? "" : "unread"}"
                        data-notification-id="${item.id}"
                    >
                        <span class="notification-icon">🔔</span>
                        <span class="notification-text">
                            <b>${escapeHTML(item.title)}</b>
                            <small>${escapeHTML(item.message)}</small>
                            <time>${formatDate(item.created_at)}</time>
                        </span>
                    </button>
                `).join("")
                : `<div class="notification-empty">
                    Belum ada notifikasi.
                   </div>`
            }
        </div>
    `;

    document.querySelector(".topbar").appendChild(panel);

    panel.querySelectorAll("[data-notification-id]").forEach(button => {
        button.addEventListener("click", async () => {
            await markNotificationRead(button.dataset.notificationId);
        });
    });
}

/* MENANDAI NOTIFIKASI SUDAH DIBACA */
async function markNotificationRead(id) {
    const { error } = await window.supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .eq("id", id);

    if (error) {
        console.error("Gagal memperbarui notifikasi:", error);
        showToast("Notifikasi gagal diperbarui.");
        return;
    }

    const item = window.allNotifications.find(
        notification => String(notification.id) === String(id)
    );

    if (item) item.is_read = true;

    renderNotificationCount();

    const panel = document.getElementById("notificationPanel");
    if (panel) panel.remove();

    renderNotificationPanel();
}

/* EVENT KLIK LONCENG DAN AKTIFKAN PUSH */
document.addEventListener("click", async (event) => {
    const pushButton = event.target.closest("#enablePushBtn");

    if (pushButton) {
        await subscribeToPush();
        return;
    }

    const notificationButton = event.target.closest("#notificationBtn");

    if (notificationButton) {
        await loadNotifications();
        renderNotificationPanel();
        return;
    }

    const panel = document.getElementById("notificationPanel");

    if (panel && !panel.contains(event.target)) {
        panel.remove();
    }
});

/* =====================================
   PUSH NOTIFICATION
===================================== */

const VAPID_PUBLIC_KEY = "BLKWFr7zYeqVQFnR7Got5JS-zj41aK2chwit_yDqfK8N1TYXccTJB3zCw0QP7JhBs4JBSbUTCMrr3xs-laF7xgs"
function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - base64String.length % 4) % 4);

    const base64 = (base64String + padding)
        .replace(/-/g, "+")
        .replace(/_/g, "/");

    const rawData = window.atob(base64);

    return Uint8Array.from(rawData, char => char.charCodeAt(0));
}

/* AKTIFKAN NOTIFIKASI PERANGKAT */
async function subscribeToPush() {
    try {
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
            showToast("Browser ini belum mendukung notifikasi push.");
            return;
        }

        if (!window.currentUser) {
            showToast("Silakan login terlebih dahulu.");
            return;
        }

        const permission = await Notification.requestPermission();

        if (permission !== "granted") {
            showToast("Izin notifikasi belum diberikan.");
            return;
        }

        const registration = await navigator.serviceWorker.ready;

        let subscription = await registration.pushManager.getSubscription();

        if (!subscription) {
            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
            });
        }

        const subscriptionData = subscription.toJSON();

        const { error } = await window.supabaseClient
            .from("push_subscriptions")
            .upsert({
                user_id: window.currentUser.id,
                endpoint: subscriptionData.endpoint,
                p256dh: subscriptionData.keys.p256dh,
                auth: subscriptionData.keys.auth
            }, {
                onConflict: "user_id,endpoint"
            });

        if (error) throw error;

        showToast("Notifikasi perangkat berhasil diaktifkan!");

        const button = document.getElementById("enablePushBtn");

        if (button) {
            button.textContent = "Notifikasi Aktif";
        }

    } catch (error) {
        console.error("Gagal mengaktifkan notifikasi:", error);
        showToast("Gagal mengaktifkan notifikasi perangkat.");
    }
}
