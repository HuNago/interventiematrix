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
const STATUSSEN = ["Idee", "In ontwikkeling", "Klaar voor toepassen", "Klaar voor opschalen"];
// Oude statuswaarden omzetten naar de nieuwe indeling
const OUDE_STATUS = { "Plan": "Idee", "In uitvoering": "In ontwikkeling", "Geïmplementeerd": "Klaar voor toepassen" };
const statusVan = (st) => OUDE_STATUS[st] || st || "";

// Indeling van de praatplaat Ideaal Proces (x/y als fractie van de afbeelding)
const IP_KOLOMMEN = [
  [0.24, "Bestaande situatie"], [0.28, "Initiatiefase"], [0.39, "Definitiefase"],
  [0.47, "Haalbaarheidsfase", "Ontwerpfase"], [0.57, "Haalbaarheidsfase", "Voorbereidingsfase"],
  [0.68, "Realisatiefase"], [0.78, "Gebruik & Beheerfase"], [0.885, "End of use fase"],
];
export function ideaalProces(pos) {
  if (!pos) return null;
  const { x, y } = pos;
  const laag = y >= 0.70 ? "Rollen" : y >= 0.53 ? "Organisatie" : x < 0.21 ? "Beleid" : "Gebied en project";
  if (laag === "Beleid") return { laag, fase: "Beleid (doorlopend)", subfase: "" };
  let fase = "Bestaande situatie", subfase = "";
  for (const [x0, f, sf] of IP_KOLOMMEN) if (x >= x0) { fase = f; subfase = sf || ""; }
  if (x < 0.24) fase = laag === "Gebied en project" ? "Bestaande situatie" : "Initiatiefase";
  return { laag, fase, subfase };
}

async function allEntries() {
  const s = store();
  const { blobs } = await s.list();
  const items = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })));
  return items.filter(Boolean).sort((a, b) => (a.aangemaakt < b.aangemaakt ? 1 : -1));
}

const eigenaarLabel = (e) => e?.organisatie || [e?.programma, e?.onderdeel].filter(Boolean).join(" / ");

// Publieke weergave: e-mail wordt nooit gedeeld, naam/organisatie alleen bij toestemming.
function publicView(e) {
  return {
    id: e.id,
    naam: e.naam,
    uitleg: e.uitleg || "",
    doel: e.doel || "",
    verandering: e.verandering || "",
    status: statusVan(e.status),
    opmerking: e.opmerking || "",
    stakeholderConcreet: e.stakeholderConcreet || "",
    eigenaar: {
      naam: e.eigenaar?.naam || "", organisatie: e.eigenaar?.organisatie || "",
      programma: e.eigenaar?.programma || "", onderdeel: e.eigenaar?.onderdeel || "",
    },
    ideaalProces: ideaalProces(e.positie),
    fases: e.fases || [],
    positie: e.positie || null,
    stakeholders: e.stakeholders || [],
    aangemaakt: e.aangemaakt,
    contact: e.contact?.toestemming
      ? { naam: e.contact.naam, organisatie: e.contact.organisatie }
      : null,
  };
}

function toCsv(entries) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["id", "aangemaakt", "interventie", "eigenaar_naam", "eigenaar_email", "email_delen_toegestaan", "organisatie", "doel", "wat_verandert", "status", "ideaal_proces_fase", "ideaal_proces_laag", "positie_x", "positie_y", "eigen_fases", "concrete_stakeholder", "stakeholders", "opmerking", "uitleg_oud", "bron", "apparaat_id", "sessie_id", "volgnummer_in_sessie", "invultijd_sec", "apparaat_type", "gewijzigd"];
  const rows = entries.map((e) => {
    const ip = ideaalProces(e.positie);
    return [
      e.id, e.aangemaakt, e.naam, e.eigenaar?.naam, e.eigenaar?.email || e.contact?.email, e.eigenaar?.emailDelen ? "ja" : "nee", eigenaarLabel(e.eigenaar),
      e.doel, e.verandering, statusVan(e.status), ip ? [ip.fase, ip.subfase].filter(Boolean).join(" / ") : "", ip?.laag || "", e.positie?.x ?? "", e.positie?.y ?? "",
      (e.fases || []).join("; "),
      e.stakeholderConcreet || "",
      (e.stakeholders || []).map((s) => `${s.abstract}${s.concreet ? " / " + s.concreet : ""}`).join("; "),
      e.opmerking, e.uitleg,
      e.meta?.bron, e.meta?.apparaat, e.meta?.sessie, e.meta?.volgnummer ?? "", e.meta?.invultijdSec ?? "", e.meta?.apparaatType, e.gewijzigd || "",
    ];
  });
  return "﻿" + [head, ...rows].map((r) => r.map(esc).join(";")).join("\r\n");
}

const parseEigenaar = (e) => ({
  naam: clean(e?.naam, 150),
  organisatie: clean(e?.organisatie, 150),
  email: clean(e?.email, 200),
  emailDelen: e?.emailDelen === true,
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
  // Beheerlijst met achtergrondgegevens (e-mail, meetgegevens) voor ontdubbelen
  if (req.method === "GET" && url.searchParams.get("admin") === "lijst") {
    if (!isAdmin(req, url)) return json({ fout: "Geen toegang" }, 401);
    return json((await allEntries()).map((e) => ({
      ...publicView(e),
      email: e.eigenaar?.email || e.contact?.email || "",
      meta: e.meta || null,
      gewijzigd: e.gewijzigd || null,
    })));
  }

  if (req.method === "GET" && url.searchParams.get("check") === "admin") {
    return isAdmin(req, url) ? json({ ok: true }) : json({ fout: "Geen toegang" }, 401);
  }

  if (req.method === "GET") {
    return json((await allEntries()).map(publicView));
  }

  // Beheer: meerdere interventies importeren (alleen met ADMIN_TOKEN). Slaat namen over die al bestaan.
  if (req.method === "POST" && url.searchParams.get("admin") === "import") {
    if (!isAdmin(req, url)) return json({ fout: "Geen toegang" }, 401);
    let lijst;
    try { lijst = await req.json(); } catch { return json({ fout: "Ongeldige invoer" }, 400); }
    if (!Array.isArray(lijst) || lijst.length > 200) return json({ fout: "Verwacht een lijst (max 200)" }, 400);
    const bestaand = new Set((await allEntries()).map((e) => (e.naam || "").trim().toLowerCase()));
    const s = store();
    let nieuw = 0, overgeslagen = 0;
    for (const item of lijst) {
      const naam = clean(item?.naam, 200);
      if (!naam || bestaand.has(naam.toLowerCase())) { overgeslagen++; continue; }
      const entry = {
        id: crypto.randomUUID(),
        aangemaakt: new Date().toISOString(),
        naam,
        eigenaar: parseEigenaar(item.eigenaar),
        doel: clean(item.doel, 3000),
        verandering: clean(item.verandering, 3000),
        status: STATUSSEN.includes(item.status) ? item.status : "",
        opmerking: clean(item.opmerking, 3000),
        stakeholderConcreet: clean(item.stakeholderConcreet, 200),
        fases: parseFases(item.fases),
        positie: parsePositie(item.positie),
        stakeholders: parseStakeholders(item.stakeholders),
        meta: { bron: "import" },
        contact: { toestemming: false },
      };
      await s.setJSON(entry.id, entry);
      bestaand.add(naam.toLowerCase()); nieuw++;
    }
    return json({ nieuw, overgeslagen });
  }

  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ fout: "Ongeldige invoer" }, 400); }

    if (clean(body.website)) return json({ ok: true }); // honeypot tegen spam

    const naam = clean(body.naam, 200);
    const eigenaar = parseEigenaar(body.eigenaar);
    const doel = clean(body.doel, 3000);
    const verandering = clean(body.verandering, 3000);
    const status = STATUSSEN.includes(body.status) ? body.status : "";
    const opmerking = clean(body.opmerking, 3000);
    const stakeholderConcreet = clean(body.stakeholderConcreet, 200);
    const fases = parseFases(body.fases);
    const positie = parsePositie(body.positie);
    const stakeholders = parseStakeholders(body.stakeholders);

    const m = body.meta || {};
    const meta = {
      apparaat: clean(m.apparaat, 40),
      sessie: clean(m.sessie, 40),
      bron: clean(m.bron, 40) || "link",
      volgnummer: Number.isInteger(m.volgnummer) ? Math.min(m.volgnummer, 999) : null,
      invultijdSec: Number.isFinite(m.invultijdSec) ? Math.max(0, Math.min(Math.round(m.invultijdSec), 86400)) : null,
      apparaatType: /Mobi|Android|iPhone/i.test(req.headers.get("user-agent") || "") ? "mobiel" : "desktop",
    };

    const fouten = [];
    if (!naam) fouten.push("naam van de interventie");
    if (!eigenaar.naam) fouten.push("je naam");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(eigenaar.email)) fouten.push("een geldig e-mailadres");
    if (!eigenaar.organisatie) fouten.push("organisatie");
    if (!positie && !fases.length) fouten.push("een plek op het Ideaal Proces of minstens één fase");
    if (!doel) fouten.push("het doel");
    if (!verandering) fouten.push("wat het verandert");
    if (!status) fouten.push("de status");
    if (fouten.length) return json({ fout: "Vul nog in: " + fouten.join(", ") + "." }, 400);

    const entry = {
      id: crypto.randomUUID(),
      aangemaakt: new Date().toISOString(),
      naam, eigenaar, doel, verandering, status, opmerking, stakeholderConcreet, fases, positie, stakeholders, meta,
      contact: { naam: eigenaar.naam, organisatie: eigenaar.organisatie, email: eigenaar.email, toestemming: true },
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
    if ("eigenaar" in body) {
      const ne = parseEigenaar(body.eigenaar);
      updated.eigenaar = { ...(current.eigenaar || {}) };
      for (const k of Object.keys(body.eigenaar || {})) if (k in ne) updated.eigenaar[k] = ne[k];
    }
    if ("status" in body && STATUSSEN.includes(body.status)) updated.status = body.status;
    if ("doel" in body) updated.doel = clean(body.doel, 3000);
    if ("stakeholderConcreet" in body) updated.stakeholderConcreet = clean(body.stakeholderConcreet, 200);
    if ("verandering" in body) updated.verandering = clean(body.verandering, 3000);
    if ("fases" in body) { const f = parseFases(body.fases); if (f.length) updated.fases = f; }
    if ("positie" in body) updated.positie = parsePositie(body.positie);
    if ("stakeholders" in body) { const st = parseStakeholders(body.stakeholders); if (st.length) updated.stakeholders = st; }
    await s.setJSON(id, updated);
    return json(publicView(updated));
  }

  return json({ fout: "Methode niet toegestaan" }, 405);
};

export const config = { path: "/api/interventies" };
