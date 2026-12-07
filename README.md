# Interventiematrix woningbouw

Deelbare webtool om interventies die het woningbouwproces versnellen te verzamelen en als matrix (interventie x stakeholder) te tonen.

## Hoe het werkt
- `public/index.html`: de pagina (uitleg, formulier, matrix). Fases staan bovenin het script (`FASES`) en zijn makkelijk aan te passen.
- `netlify/functions/interventies.mjs`: API op `/api/interventies` (GET = lijst, POST = toevoegen).
- Opslag in **Netlify Blobs** (zit standaard in Netlify, geen database nodig).
- E-mailadressen worden nooit publiek getoond. Naam en organisatie alleen bij toestemming.

## Online zetten
Slepen naar Netlify Drop werkt **niet** (functies hebben een build nodig). Kies een van deze:

**Via GitHub (aanrader)**
1. Zet deze map in een GitHub-repo.
2. Netlify > Add new site > Import from Git > kies de repo. Instellingen worden uit `netlify.toml` gehaald.

**Via de Netlify CLI**
```
npm install
npx netlify-cli login
npx netlify-cli deploy --prod
```

## Export met e-mailadressen
1. Netlify > Site configuration > Environment variables > voeg `ADMIN_TOKEN` toe met een lang geheim wachtwoord.
2. Redeploy.
3. Open `https://<jouw-site>.netlify.app/api/interventies?export=csv&token=<ADMIN_TOKEN>` voor een CSV (opent in Excel).

## Lokaal testen
```
npm install
npx netlify-cli dev
```

## Beheer
Verwijderen of aanpassen van inzendingen zit er nog niet in. Dat kan via het Netlify-dashboard (Blobs) of als extra functie.
