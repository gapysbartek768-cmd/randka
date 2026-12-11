import { randomUUID, timingSafeEqual } from "node:crypto";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const baseHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  // Jeśli frontend jest na tej samej domenie Netlify, możesz usunąć CORS.
  // W przeciwnym razie ustaw ALLOWED_ORIGIN w zmiennych środowiskowych.
  "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-admin-password"
};

function response(statusCode, data) {
  return {
    statusCode,
    headers: baseHeaders,
    body: data === null ? "" : JSON.stringify(data)
  };
}

async function supabase(path, options = {}) {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Brak konfiguracji Supabase (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    return await fetch(`${url}/rest/v1/${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...options.headers
      }
    });
  } finally {
    clearTimeout(timeout);
  }
}

function safeCompare(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isNonEmptyString(value, maxLength) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

function validateAndSanitize(choice, answer) {
  if (!["TAK", "NIE"].includes(choice)) {
    return { error: "Nieprawidłowa odpowiedź" };
  }

  if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
    return { error: "Nieprawidłowa odpowiedź" };
  }

  if (choice === "TAK") {
    if (
      !isNonEmptyString(answer.data, 40) ||
      !isNonEmptyString(answer.godzina, 20) ||
      !isNonEmptyString(answer.miejsce, 160)
    ) {
      return { error: "Uzupełnij dane randki" };
    }

    return {
      answer: {
        data: answer.data.trim(),
        godzina: answer.godzina.trim(),
        miejsce: answer.miejsce.trim()
      }
    };
  }

  // choice === "NIE"
  const powod = String(answer.powod ?? "");

  if (powod.length > 1000) {
    return { error: "Odpowiedź jest za długa" };
  }

  return { answer: { powod: powod.trim() } };
}

export async function handler(event) {
  try {
    const method = event.httpMethod;

    if (method === "OPTIONS") {
      return response(204, null);
    }

    // ---------- POST: zapis odpowiedzi ----------
    if (method === "POST") {
      let body;

      try {
        body = JSON.parse(event.body || "{}");
      } catch {
        return response(400, { error: "Nieprawidłowy format danych" });
      }

      const validated = validateAndSanitize(body?.choice, body?.answer);

      if (validated.error) {
        return response(400, { error: validated.error });
      }

      const token = randomUUID();

      const result = await supabase("responses", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          access_token: token,
          choice: body.choice,
          answer: validated.answer
        })
      });

      if (!result.ok) {
        console.error("SUPABASE INSERT ERROR:", result.status, await result.text());
        return response(500, { error: "Nie udało się zapisać odpowiedzi" });
      }

      return response(200, { token });
    }

    // ---------- GET ----------
    if (method === "GET") {
      const params = event.queryStringParameters || {};

      // Pobranie pojedynczej odpowiedzi po tokenie
      if (params.token) {
        if (!UUID_REGEX.test(params.token)) {
          return response(400, { error: "Nieprawidłowy token" });
        }

        const result = await supabase(
          `responses?access_token=secret~+removed)}&select=choice,answer,created_at`
        );

        if (!result.ok) {
          console.error("SUPABASE SELECT ERROR:", result.status, await result.text());
          return response(500, { error: "Błąd bazy danych" });
        }

        const rows = await result.json();

        if (!rows.length) {
          return response(404, { error: "Nie znaleziono odpowiedzi" });
        }

        return response(200, rows[0]);
      }

      // Lista wszystkich odpowiedzi (admin)
      const password = event.headers?.["x-admin-password"];

      if (
        !process.env.ADMIN_PASSWORD ||
        !safeCompare(password, process.env.ADMIN_PASSWORD)
      ) {
        return response(401, { error: "Nieprawidłowe hasło" });
      }

      const result = await supabase(
        "responses?select=choice,answer,created_at&order=created_at.desc"
      );

      if (!result.ok) {
        console.error("SUPABASE LIST ERROR:", result.status, await result.text());
        return response(500, { error: "Błąd bazy danych" });
      }

      return response(200, await result.json());
    }

    return response(405, { error: "Niedozwolona metoda" });
  } catch (error) {
    console.error("FUNCTION ERROR:", error);
    return response(500, { error: "Wystąpił błąd serwera" });
  }
}
