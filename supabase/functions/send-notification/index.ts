
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return Response.json(
      { error: "Metode tidak diizinkan." },
      { status: 405, headers: corsHeaders }
    );
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const resendKey = Deno.env.get("RESEND_API_KEY");

    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      return Response.json(
        { error: "Login diperlukan." },
        { status: 401, headers: corsHeaders }
      );
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: {
        headers: { Authorization: authorization },
      },
    });

    const { data: authData, error: authError } =
      await userClient.auth.getUser();

    if (authError || !authData.user) {
      return Response.json(
        { error: "Sesi login tidak valid." },
        { status: 401, headers: corsHeaders }
      );
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const callerId = authData.user.id;

    const { report_id, event_type } = await req.json();

    if (
      !report_id ||
      !["new_report", "status_update"].includes(event_type)
    ) {
      return Response.json(
        { error: "Data permintaan tidak valid." },
        { status: 400, headers: corsHeaders }
      );
    }

    const { data: report, error: reportError } = await admin
      .from("reports")
      .select("id, user_id, facility, status")
      .eq("id", report_id)
      .single();

    if (reportError || !report) {
      return Response.json(
        { error: "Laporan tidak ditemukan." },
        { status: 404, headers: corsHeaders }
      );
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", callerId)
      .single();

    if (!profile) {
      return Response.json(
        { error: "Profil pengguna tidak ditemukan." },
        { status: 403, headers: corsHeaders }
      );
    }

    let recipientIds: string[] = [];
    let title = "";
    let message = "";

    if (event_type === "new_report") {
      if (
        profile.role !== "anak" ||
        report.user_id !== callerId
      ) {
        return Response.json(
          { error: "Tidak memiliki izin." },
          { status: 403, headers: corsHeaders }
        );
      }

      const { data: owners, error: ownerError } = await admin
        .from("profiles")
        .select("id")
        .eq("role", "pemilik");

      if (ownerError) throw ownerError;

      recipientIds = (owners || []).map((item) => item.id);
      title = "Laporan Kerusakan Baru";
      message = `Ada laporan kerusakan ${report.facility} dari penghuni kos.`;
    }

    if (event_type === "status_update") {
      if (profile.role !== "pemilik") {
        return Response.json(
          { error: "Hanya pemilik kos yang dapat mengubah status." },
          { status: 403, headers: corsHeaders }
        );
      }

      recipientIds = [report.user_id];
      title = "Status Laporan Diperbarui";
      message = `Status laporan ${report.facility} berubah menjadi ${report.status}.`;
    }

    if (recipientIds.length === 0) {
      return Response.json(
        { message: "Tidak ada penerima notifikasi." },
        { headers: corsHeaders }
      );
    }

    // =====================================
    // 1. MENGIRIM EMAIL MELALUI RESEND
    // =====================================

    let emailSent = 0;
    const emailErrors: string[] = [];

    if (resendKey) {
      const emailResults = await Promise.allSettled(
        recipientIds.map(async (userId) => {
          const { data, error } =
            await admin.auth.admin.getUserById(userId);

          if (error) throw error;

          const email = data.user?.email;

          if (!email) {
            throw new Error("Email penerima tidak ditemukan.");
          }

          const response = await fetch(
            "https://api.resend.com/emails",
            {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${resendKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                from: "INDAH KOST <onboarding@resend.dev>",
                to: [email],
                subject: title,
                html: `
                  <div style="font-family: Arial, sans-serif; padding: 20px;">
                    <h2>INDAH KOST</h2>
                    <h3>${title}</h3>
                    <p>${message}</p>
                    <p>Silakan buka website INDAH KOST
                    untuk melihat detail laporan.</p>
                  </div>
                `,
              }),
            }
          );

          const result = await response.json();

          if (!response.ok) {
            throw new Error(
              result.message || "Gagal mengirim email."
            );
          }

          return result;
        })
      );

      emailResults.forEach((result) => {
        if (result.status === "fulfilled") {
          emailSent++;
        } else {
          emailErrors.push(String(result.reason));
          console.error("Email gagal:", result.reason);
        }
      });
    }

    // =====================================
    // 2. MENGIRIM PUSH NOTIFICATION
    // =====================================

    let pushSent = 0;
    let pushTotal = 0;
    let pushError = "";

    const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    const subject = Deno.env.get("VAPID_SUBJECT");

    if (publicKey && privateKey && subject) {
      try {
        webpush.setVapidDetails(
          subject,
          publicKey,
          privateKey
        );

        const { data: subscriptions, error: subError } =
          await admin
            .from("push_subscriptions")
            .select("user_id, endpoint, p256dh, auth")
            .in("user_id", recipientIds);

        if (subError) throw subError;

        pushTotal = subscriptions?.length || 0;

        const results = await Promise.allSettled(
          (subscriptions || []).map((item) =>
            webpush.sendNotification(
              {
                endpoint: item.endpoint,
                keys: {
                  p256dh: item.p256dh,
                  auth: item.auth,
                },
              },
              JSON.stringify({
                title,
                message,
                url: "/",
              })
            )
          )
        );

        pushSent = results.filter(
          (result) => result.status === "fulfilled"
        ).length;

      } catch (error) {
        pushError = String(error);
        console.error("Push notification error:", error);
      }
    } else {
      pushError = "Pengaturan VAPID belum lengkap.";
    }

    return Response.json(
      {
        message: "Proses notifikasi selesai.",
        email_sent: emailSent,
        email_errors: emailErrors,
        push_total: pushTotal,
        push_sent: pushSent,
        push_error: pushError,
      },
      { headers: corsHeaders }
    );

  } catch (error) {
    console.error("Notification error:", error);

    return Response.json(
      {
        error: "Gagal mengirim notifikasi.",
        detail: error instanceof Error
          ? error.message
          : String(error),
      },
      { status: 500, headers: corsHeaders }
    );
  }
});
