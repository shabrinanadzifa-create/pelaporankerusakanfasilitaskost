
self.addEventListener("push", event => {
    let data = {
        title: "INDAH KOST",
        message: "Ada notifikasi baru."
    };

    if (event.data) {
        try {
            data = event.data.json();
        } catch (error) {
            data.message = event.data.text();
        }
    }

    event.waitUntil(
        self.registration.showNotification(data.title || "INDAH KOST", {
            body: data.message || "Ada notifikasi baru.",
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            data: {
                url: data.url || "/"
            }
        })
    );
});

self.addEventListener("notificationclick", event => {
    event.notification.close();

    event.waitUntil(
        clients.matchAll({
            type: "window",
            includeUncontrolled: true
        }).then(windowClients => {
            for (const client of windowClients) {
                if ("focus" in client) {
                    client.navigate(event.notification.data.url);
                    return client.focus();
                }
            }

            return clients.openWindow(event.notification.data.url);
        })
    );
});
