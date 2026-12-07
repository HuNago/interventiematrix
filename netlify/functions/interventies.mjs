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

async function allEntries() {
  const s = store();
  const { blobs } = await s.list();
  const items = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })));
  return items.filter(Boolean).sort((a, b) => (a.aangemaakt < b.aangemaakt ? 1 : -1));
}

// Publieke weergave: e-mail wordt nooit gedeeld, naam/organisatie alleen bij toestemming.
function publicView(e) {
  return {
    id: e.id,
    naam: e.naam,
    uitleg: e.uitleg,
    fases: e.fases || [],
    stakeholders: e.stakeholders,
    aangemaakt: e.aangemaakt,
    contact: e.contact.toestemming
      ? { naam: e.contact.naam, organisatie: e.contact.organisatie }
      : null,
  };
}

function toCsv(entries) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["id", "aangemaakt", "interventie", "uitleg", "fases", "stakeholders", "contact_naam", "contact_organisatie", "contact_email", "toestemming_contact"];
  const rows = entries.map((e) => [
    e.id, e.aangemaakt, e.naam, e.uitleg, (e.fases || []).join("; "),
    e.stakeholders.map((s) => `${s.abstract}${s.concreet ? " / " + s.concreet : ""}`).join("; "),
    e.contact.naam, e.contact.organisatie, e.contact.email, e.contact.toestemming ? "ja" : "nee",
  ]);
  return "﻿" + [head, ...rows].map((r) => r.map(esc).join(";")).join("\r\n");
}

export default async (req) => {
  const url = new URL(req.url);

  // Export voor beheerder: /api/interventies?export=csv&token=...
  if (req.method === "GET" && url.searchParams.get("export") === "csv") {
    const token = Netlify.env.get("ADMIN_TOKEN");
    if (!token || url.searchParams.get("token") !== token) return json({ fout: "Geen toegang" }, 401);
    return new Response(toCsv(await allEntries()), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="interventies.csv"',
      },
    });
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
    const stakeholders = (Array.isArray(body.stakeholders) ? body.stakeholders : [])
      .slice(0, 20)
      .map((s) => ({ abstract: clean(s?.abstract, 100), concreet: clean(s?.concreet, 150) }))
      .filter((s) => s.abstract);

    const fases = (Array.isArray(body.fases) ? body.fases : [])
      .slice(0, 12).map((f) => clean(f, 80)).filter(Boolean);

    const c = body.contact || {};
    const contact = {
      naam: clean(c.naam, 150),
      organisatie: clean(c.organisatie, 150),
      email: clean(c.email, 200),
      toestemming: c.toestemming === true,
    };

    if (!naam || !uitleg || stakeholders.length === 0 || fases.length === 0) {
      return json({ fout: "Vul de naam, de uitleg, minstens één fase en minstens één stakeholder in." }, 400);
    }
    if (contact.toestemming && !contact.email) {
      return json({ fout: "Vul een e-mailadres in als we je mogen benaderen." }, 400);
    }

    const entry = {
      id: crypto.randomUUID(),
      aangemaakt: new Date().toISOString(),
      naam, uitleg, fases, stakeholders, contact,
    };
    await store().setJSON(entry.id, entry);
    return json(publicView(entry), 201);
  }

  return json({ fout: "Methode niet toegestaan" }, 405);
};

export const config = { path: "/api/interventies" };
