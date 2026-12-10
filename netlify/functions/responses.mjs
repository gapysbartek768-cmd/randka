import { randomUUID } from "node:crypto";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store"
};

function response(statusCode, data) {
  return {
    statusCode,
    headers,
    body: JSON.stringify(data)
  };
}

async function supabase(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Brak konfiguracji Supabase");
  }

  return fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      "Content-Type": "application/json",
      ...options.headers
    }
  });
}

export async function handler(event) {
  try {
    if (event.httpMethod === "POST") {
      let body;

      try {
        body = JSON.parse(event.body || "{}");
      } catch {
        return response(400, {
          error: "Nieprawidłowy format danych"
        });
      }

      const { choice, answer } = body;

      if (
        !["TAK", "NIE"].includes(choice) ||
        !answer ||
        typeof answer !== "object"
      ) {
        return response(400, {
          error: "Nieprawidłowa odpowiedź"
        });
      }

      if (choice === "TAK") {
        if (
          !answer.data ||
          !answer.godzina ||
          !answer.miejsce ||
          typeof answer.miejsce !== "string" ||
          answer.miejsce.length > 160
        ) {
          return response(400, {
            error: "Uzupełnij dane randki"
          });
        }
      }

      if (
        choice === "NIE" &&
        String(answer.powod || "").length > 1000
      ) {
        return response(400, {
          error: "Odpowiedź jest za długa"
        });
      }

      const token = randomUUID();

      const result = await supabase("responses", {
        method: "POST",
        headers: {
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          access_token: token,
          choice,
          answer
        })
      });

      if (!result.ok) {
        const errorDetails = await result.text();

        console.error("SUPABASE INSERT ERROR:", result.status, errorDetails);

        return response(500, {
          error: "Nie udało się zapisać odpowiedzi",
          details: errorDetails,
          status: result.status
        });
      }

      return response(200, { token });
    }

    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};

      if (params.token) {
        const result = await supabase(
          `responses?access_token=eq.${encodeURIComponent(params.token)}&select=choice,answer,created_at`
        );

        if (!result.ok) {
          const errorDetails = await result.text();

          return response(500, {
            error: "Błąd bazy danych",
            details: errorDetails,
            status: result.status
          });
        }

        const rows = await result.json();

        if (!rows.length) {
          return response(404, {
            error: "Nie znaleziono odpowiedzi"
          });
        }

        return response(200, rows[0]);
      }

      const password = event.headers["x-admin-password"];

      if (
        !process.env.ADMIN_PASSWORD ||
        password !== process.env.ADMIN_PASSWORD
      ) {
        return response(401, {
          error: "Nieprawidłowe hasło"
        });
      }

      const result = await supabase(
        "responses?select=choice,answer,created_at&order=created_at.desc"
      );

      if (!result.ok) {
        const errorDetails = await result.text();

        return response(500, {
          error: "Błąd bazy danych",
          details: errorDetails,
          status: result.status
        });
      }

      return response(200, await result.json());
    }

    return response(405, {
      error: "Niedozwolona metoda"
    });

  } catch (error) {
    console.error("FUNCTION ERROR:", error);

    return response(500, {
      error: "Wystąpił błąd serwera"
    });
  }
}
