import "dotenv/config";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

const HEADERS = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    "Content-Type": "application/json",
}

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.error(
        "db.js: не найдены SUPABASE_URL или SUPABASE_ANON_KEY в .env\n" +
        "Проверь: URL заканчивается на .supabase.co, ключ начинается с eyJ...",
    );
    process.exit(1);
}

export class HttpError extends Error {
    constructor(status, body, where) {
        super(`${where}: ${status} - ${body}`);
        this.status = status;
        this.body = body;
    }
}

function tableUrl(table, query = "") {
    return `${SUPABASE_URL}/rest/v1/${table}${query}`;
}

export async function dbSelect(table, query = "select=*") {
    const res = await fetch(tableUrl(table, `?${query}`), {
        headers: { ...HEADERS, Accept: "application/json"},
    });

    if (!res.ok) {
        const body = await res.text();
        throw new HttpError(res.status, body, `dbSelect(${table})`);
    }
    return res.json();      
}

export async function dbInsert(table, row) {
    const res = await fetch(tableUrl(table), {
        method: "POST",
        headers: { ...HEADERS, Prefer: "return=representation" },
        body: JSON.stringify(row),
    });
    if (!res.ok) {
        const body = await res.text();
        throw new HttpError(res.status, body, `dbInsert(${table})`);
    }
    const rows = await res.json();
    return rows[0];
}

export async function dbUpsert(table, row, conflict) {
    const res = await fetch(tableUrl(table), {
        method: "POST",
        headers: {
            ...HEADERS,
            Prefer: "resolution=merge-duplicates,return=representation",
            "X-Upsert-Conflict-Target": conflict,
        },
        body: JSON.stringify(row),
    });
    if (!res.ok) {
        const body = await res.text();
        throw new HttpError(res.status, body, `dbUpsert(${table})`);
    }
    const rows = await res.json();
    return rows[0];
}

export async function updatePracticedWords(words) {
    const now = new Date().toISOString();
    if (!Array.isArray(words) || !words.length) {
        return;
    }

    for (const word of words) {
        await fetch(
            tableUrl(
                "dictionary_words",
                `?en=eq.${encodeURIComponent(word)}`
            ),
            {
                method: "PATCH",
                headers: HEADERS,
                body: JSON.stringify({
                    last_practiced_at: now
                })
            }
        );
    }
}