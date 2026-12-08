import { getStore } from "@netlify/blobs";

// Opslag: elke inzending is een eigen JSON-blob in de store "interventies".
const store = () => getStore({ name: "interventies", consistency: "strong" });

const clean = (v, max = 2000) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const ID_RE = /^[0-9a-f-]{36}$/i;

async function allEntries() {
  const s = store();
  const { blobs } = await s.list();
  const items = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })));
  return items.filter(Boolean).sort((a, b) => (a.aangemaakt < b.aangemaakt ? 1 : -1));
}

const eigenaarLabel = (e) => [e?.programma, e?.onderdeel].filter(Boolean).join(" / ");

// Publieke weergave: e-mail wordt nooit gedeeld, naam/organisatie alleen bij toestemming.
function publicView(e) {
  return {
    id: e.id,
    naam: e.naam,
    uitleg: e.uitleg,
    eigenaar: e.eigenaar || { programma: "", onderdeel: "" },
    fases: e.fases || [],
    positie: e.positie || null,
    stakeholders: e.stakeholders,
    aangemaakt: e.aangemaakt,
    contact: e.contact.toestemming
      ? { naam: e.contact.naam, organisatie: e.contact.organisatie }
      : null,
  };
}

function toCsv(entries) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["id", "aangemaakt", "interventie", "eigenaar", "uitleg", "fases", "stakeholders", "contact_naam", "contact_organisatie", "contact_email", "toestemming_contact"];
  const rows = entries.map((e) => [
    e.id, e.aangemaakt, e.naam, eigenaarLabel(e.eigenaar), e.uitleg, (e.fases || []).join("; "),
    e.stakeholders.map((s) => `${s.abstract}${s.concreet ? " / " + s.concreet : ""}`).join("; "),
    e.contact.naam, e.contact.organisatie, e.contact.email, e.contact.toestemming ? "ja" : "nee",
  ]);
  return "﻿" + [head, ...rows].map((r) => r.map(esc).join(";")).join("\r\n");
}

const parseEigenaar = (e) => ({
  programma: clean(e?.programma, 120),
  onderdeel: clean(e?.onderdeel, 120),
});
const parsePositie = (p) => {
  const x = Number(p?.x), y = Number(p?.y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1
    ? { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 } : null;
};
const parseFases = (f) => (Array.isArray(f) ? f : []).slice(0, 12).map((x) => clean(x, 80)).filter(Boolean);
const parseStakeholders = (list) => (Array.isArray(list) ? list : [])
  .slice(0, 20)
  .map((s) => ({ abstract: clean(s?.abstract, 100), concreet: clean(s?.concreet, 150) }))
  .filter((s) => s.abstract);

function isAdmin(req, url) {
  const token = Netlify.env.get("ADMIN_TOKEN");
  const given = req.headers.get("x-admin-token") || url.searchParams.get("token");
  return Boolean(token) && given === token;
}

export default async (req) => {
  const url = new URL(req.url);

  // Export voor beheerder: /api/interventies?export=csv&token=...
  if (req.method === "GET" && url.searchParams.get("export") === "csv") {
    if (!isAdmin(req, url)) return json({ fout: "Geen toegang" }, 401);
    return new Response(toCsv(await allEntries()), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="interventies.csv"',
      },
    });
  }

  // Controle of een beheerderswachtwoord klopt
  if (req.method === "GET" && url.searchParams.get("check") === "admin") {
    return isAdmin(req, url) ? json({ ok: true }) : json({ fout: "Geen toegang" }, 401);
  }

  if (req.method === "GET") {
    return json((await allEntries()).map(publicView));
  }

  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ fout: "Ongeldige invoer" }, 400); }

    if (clean(body.website)) return json({ ok: true }); // honeypot tegen spam

    const naam = clean(body.naam, 200);
    const uitleg = clean(body.uitleg, 4000);
    const eigenaar = parseEigenaar(body.eigenaar);
    const fases = parseFases(body.fases);
    const stakeholders = parseStakeholders(body.stakeholders);
    const positie = parsePositie(body.positie);

    const c = body.contact || {};
    const contact = {
      naam: clean(c.naam, 150),
      organisatie: clean(c.organisatie, 150),
      email: clean(c.email, 200),
      toestemming: c.toestemming === true,
    };

    if (!naam || !uitleg || !eigenaar.programma || stakeholders.length === 0 || fases.length === 0) {
      return json({ fout: "Vul de naam, de eigenaar, de uitleg, minstens één fase en minstens één stakeholder in." }, 400);
    }
    if (contact.toestemming && !contact.email) {
      return json({ fout: "Vul een e-mailadres in als we je mogen benaderen." }, 400);
    }

    const entry = {
      id: crypto.randomUUID(),
      aangemaakt: new Date().toISOString(),
      naam, uitleg, eigenaar, fases, positie, stakeholders, contact,
    };
    await store().setJSON(entry.id, entry);
    return json(publicView(entry), 201);
  }

  // Beheer: aanpassen (PUT) en verwijderen (DELETE), alleen met ADMIN_TOKEN
  if (req.method === "PUT" || req.method === "DELETE") {
    if (!isAdmin(req, url)) return json({ fout: "Geen toegang" }, 401);
    const id = url.searchParams.get("id") || "";
    if (!ID_RE.test(id)) return json({ fout: "Ongeldig id" }, 400);
    const s = store();
    const current = await s.get(id, { type: "json" });
    if (!current) return json({ fout: "Niet gevonden" }, 404);

    if (req.method === "DELETE") {
      await s.delete(id);
      return json({ ok: true });
    }

    let body;
    try { body = await req.json(); } catch { return json({ fout: "Ongeldige invoer" }, 400); }
    const updated = { ...current, gewijzigd: new Date().toISOString() };
    if ("naam" in body) updated.naam = clean(body.naam, 200) || current.naam;
    if ("uitleg" in body) updated.uitleg = clean(body.uitleg, 4000) || current.uitleg;
    if ("eigenaar" in body) updated.eigenaar = parseEigenaar(body.eigenaar);
    if ("fases" in body) { const f = parseFases(body.fases); if (f.length) updated.fases = f; }
    if ("positie" in body) updated.positie = parsePositie(body.positie);
    if ("stakeholders" in body) { const st = parseStakeholders(body.stakeholders); if (st.length) updated.stakeholders = st; }
    await s.setJSON(id, updated);
    return json(publicView(updated));
  }

  return json({ fout: "Methode niet toegestaan" }, 405);
};

export const config = { path: "/api/interventies" };
