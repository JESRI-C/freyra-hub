# N04 og R08 - isoleret forslag til lokal gennemgang

Basis er 29ad274b9d16d7145433622fa1e3dda42f5d7ca2, Git-træ 5650b1417b870852963cfd9835406fd725e7b4f1. Forslaget ligger udelukkende i proposals/n04-r08. Ingen eksisterende appfiler eller migrationer ændres. Ingen tjeneste startes. Brug kun den medfølgende prøve i hukommelsen. SQL-filen er til vurdering, ikke en driftsmigration.

## Kør fra roden af en isoleret kopi

Anvend patchen én gang i en ren kopi af basis. Brug Node 22.24 eller en kompatibel version, npm og Bash. Første npm ci kan udelades, hvis projektets låste pakker allerede er installeret.

    npm ci --ignore-scripts --no-audit --no-fund
    npm ci --prefix proposals/n04-r08 --ignore-scripts --no-audit --no-fund
    bash proposals/n04-r08/run.sh

På en anden lokal kandidat kan nedenstående kontrol køres uden installation og uden at ændre den kandidat. Den sammenholder 91 filer med basis, normaliserer CRLF og finder også nye relevante SQL-filer under supabase/migrations. Exit 2 betyder at filerne skal sammenholdes. Små ændringer kan være harmløse. Kontrollen kan ikke afgøre om en anden implementering fagligt overlapper. Den undersøger ingen databaseserver.

    node proposals/n04-r08/overlap.mjs "/sti/til/den/anden/kopi"

## Prøve og afgrænsning

- run.mjs --before gentager de 14 tidligere risikotilfælde og tre positive kontroller med den aktuelle rapportstruktur. BASE betyder reproduceret adfærd. Grundkoden accepterer alle 14 indsættelser.
- run.mjs starter en ny PGlite 0.6.3 i hukommelsen med forslaget. 89 prøver omfatter de samme 17. 13 risikotilfælde afvises ved skrivning. Nummer 12 bevares som intern tekst uden resultat og giver nul rækker i den godkendte visning. De tre positive prøver bevares. Ingen ordliste over arter eller finansiering.
- bridge.check.mjs er en separat prøve med getReportRevisions, saveReportDocument, loadReviewedReportObservations, eksisterende PDF-eksport og SQL-funktionen save_report_revision. Den bruger fiktive data, simuleret transport og ingen neural tjeneste. Den sammenholder dansk formatering, to fotos, vurdering, indlæsning og senere bortfald af en kvittering.
- fixture.mjs genbruger adgangsfunktioner, restriktive politikker, centerlinjer, observationer, jobkort, felttjek af kvitteringer, rapporter samt kladdevalidering direkte fra repositoryets SQL. Testidentiteter og støtteobjekter er lokale. Fotopunktvisningen er reduceret til de testede felter. Lager, dronevalidering, gruppeadgang og hele Supabase er ikke afprøvet. Der er ikke kørt en prøve med to samtidige Postgres-sessioner.
- Roller omfatter projektleder, administrator, redaktør, felt, læser, udenforstående og anonym. En simuleret ejer ændrer kun lokale testdata for at afprøve mistede kilder, ændrede rettigheder og forældelse. De to originale testfotos fra N2 genskabes byte for byte. Ændringer af simuleringerne rulles tilbage.
- 4d79799 var et tidligere separat eksperiment. Det skal ikke anvendes sammen med dette forslag. De to forslag kontrollerer begge public_page på project_workspace_entries. R05 i lokal samling berører også rapporttriggere. Sammenhold især rækkefølge og om de kanoniske data nu er ændret. 6b7f91d er omtalt i Scrumplanen, men den lokale kopi kunne ikke læses her.

## Beslutningspunkter for lokal integration

1. **Intern tekst og godkendt gengivelse.** Behold redigerbare noter i project_workspace_entries. Med tomt results er teksten kun intern, uanset overskrift. Ved valgt resultat skal titel og hele payload svare til godkendt indhold. Kilden er rapportrevisionens UUID, kolon og observationens UUID. Ingen ny udgivelsesfunktion. Den lokale visning skal eksplicit læse public.r08_verified_copy som autentificeret projektbruger. Den rå kladdetabel må aldrig bruges som godkendt formidling. Genlæs ved brugerskift, tilbagetrækning og før eksport. Vis intet godkendt ved fejl. Denne ændring af klienten er ikke i forslaget.
2. **Tekst og person.** I forslaget binder review og approved samme rapportindhold. To forskellige personer skal indsende og godkende. Den sidste skal have can_manage_project. Vurdering af en observation kræver skriveret og en anden person end registranten. Dette er foreslåede rolleafgrænsninger. Udført job v2 genererer fortsat kladde v1. Workflowets egne triggere og adgangskontroller bevares.
3. **Kilder.** Det gennemgåede observationsafsnit skal matche hele databasens registreringer, rækkefølge, kilde-id’er, kontrollerede originaler, versioner, person og tidspunkt. Serveren kontrollerer strukturerede modeldata før og efter rapportens almindelige triggere. Frit formulerede påstandes sandhed kan kun vurderes fagligt. Den godkendte visning er afgrænset til vandløb, vegetation og træer. Titel, afsnit 1, 4 og 10 og den valgte kilde bindes sammen. Anden brug af skabeloner skal vurderes separat.
4. **Rettelse og tilbagetrækning.** Ny rapportkladde eller en senere intern version skjuler straks den tidligere tekst ved genlæsning. Efter rettelse kræves ny gennemgang, godkendelse og kildehenvisning. Ingen tidligere rækker omskrives. En manglende eller udskiftet kilde fjerner også visningen.
5. **Ældre vurderinger.** Den foreslåede kolonne n04_evidence_hash på watercourse_observation_reviews er tom på ældre rækker. Disse kan ikke bruges til ny godkendelse eller den nye visning uden et nyt dokumenteret grundlag. Det eksisterende skema har én vurdering pr. observation. Aftal en særskilt versionsvej for ældre observationer før eventuel indførelse. Ingen automatisk eftergodkendelse.
6. **Afprøv før integration.** Genkør fulde migrationer og RLS på et separat testmiljø, herunder den lokale R05-trigger, samtidige godkendelser, låse, historiske data, reelle feltkvitteringer, skift af rolle og tidszone samt større sager. Dansk gengivelse i guard.sql følger klientens format på basisversionen og er følsom for senere tekstændringer. En fælles versionsstyret gengivelse bør afløse dobbelt formatering.
