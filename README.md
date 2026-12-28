# PCR Logboek

Controleert met het temperatuurlog van een PCR-machine of een run het programma heeft gevolgd: per cyclus en per stap, op temperatuur en tijd.

*English: checks in the temperature log of a thermal cycler whether a run followed its programme, for every cycle and step. Use the English button at the top right.*

<!-- screenshots:start -->
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png"><img src="docs/screenshots/overview.png" alt="Het voorbeeld in PCR Logboek" width="1200"></picture>
<!-- screenshots:end -->

## Gebruiken

1. Download `Thermal-Cycler-Log-Reader.html` bij [Releases](../../releases/latest).
2. Dubbelklik op het bestand. Het opent in je browser.
3. Sleep een logbestand in het venster.

Installeren is niet nodig. Op het startscherm staat een verzonnen voorbeeld met een paar fouten erin.

## Welke bestanden

| Bestand | Programma |
| --- | --- |
| `.eds` of `messages.log` van QuantStudio 3, 5 en 7 Pro, StepOnePlus en ViiA 7 | staat al in het log |
| CSV of tekst met een kolom tijd en een kolom temperatuur, van een andere machine of een losse temperatuurlogger | typ je erbij |

Niet elk `.eds`-bestand heeft een temperatuurlog. In de geteste bestanden van de 7500 ontbrak het. Bestanden van Bio-Rad (`.pcrd`) worden niet gelezen.

## Wat het kan

- Laat zien welke stappen te warm, te koud, te kort of te lang waren, en in welke cyclus.
- Vindt ontbrekende en extra cycli, een afgebroken run en gaten in het log.
- Meldt een deksel dat buiten de grens komt, en cycli waarin het blok trager opwarmde of afkoelde dan in de andere cycli.
- Tekent de hele run. Klik op een afwijking om erheen te gaan.
- Vergelijkt het log ook met je eigen protocol: vervang het programma in het tekstvak.
- Slaat alle stappen op als CSV en drukt een overzicht af (of pdf).

Een programma typ je met één fase per regel:

```
95 10:00
40x 95 0:15, 60 1:00
10x 65 0:30 -0,5/c, 72 0:45     # touchdown: elke cyclus 0,5 °C lager
4 ∞
```

## Zo wordt vergeleken

- Een stap begint als het monster binnen 1 °C van de ingestelde temperatuur is. Zo deden de machines in de testbestanden het ook. De temperatuur telt vanaf 5 seconden daarna. Een stap van 5 seconden of korter hoeft alleen binnen 1 °C te komen.
- Het log van de machine noemt begin en eind van elke stap. In een tabel zoekt het programma waar de temperatuur stilstaat, en legt die stukken naast het programma.
- Is er minder dan één meting per vijfde deel van de kortste stap, dan volgt er geen oordeel.

## Internet en updates

Je bestanden blijven op je eigen computer. Zodra je een bestand opent, blokkeert de browser elke verbinding. Het kijkt hoogstens één keer per dag bij GitHub of er een nieuwe versie is; uitzetten kan bij *Uitleg*. Met *Bijwerken* vervangt het zichzelf in Chrome en Edge. In andere browsers download je zo het nieuwe bestand.

## Waar je op moet letten

- Een log bevat wat de machine zelf meet of berekent. Een machine die verkeerd meet, merk je zo niet op. Daarvoor is een losse, gekalibreerde temperatuurmeter nodig.
- De standaardgrenzen zijn een keuze van dit programma en geen norm: 0,5 °C, 3 °C voor het deksel, 1 s bij een log van de machine en 5 s bij een tabel. Ter vergelijking: Thermo Fisher noemt voor de ProFlex een nauwkeurigheid van ±0,25 °C en laat bij de Veriti het deksel ±3 °C afwijken.
- Ontbreken er cycli, dan worden de laatste als ontbrekend getoond. Het log zegt niet welke het waren.
- Bedoeld voor studie en controle, niet gevalideerd voor diagnostiek of zaakonderzoek.

### Getest

Met 32 openbare runs die een temperatuurlog hebben (21 van de ViiA 7, 7 van de StepOnePlus, 3 van de QuantStudio 3/5 en 1 van de QuantStudio 7 Pro; samen 3475 stappen):

- **Log van de machine:** alle 32 voltooide runs volgden hun programma volgens de standaardgrenzen. De grenzen zijn gekozen terwijl deze bestanden bekend waren. Het programma uit het log was bij alle 31 bestanden met een `tcprotocol.xml` gelijk aan het programma daarin.
- **Alleen de temperatuurlijn**, alsof het een tabel was: alle stappen werden teruggevonden. Het begin week in 90% van de stappen −0,5 tot +0,1 s af van het log en het eind +0,8 tot +1,7 s; de uitersten waren −3,0 en +3,5 s. Bij 14 runs gaf het programma geen oordeel, omdat een stap van 1 s te kort is voor één meting per seconde.
- **Verkeerd programma:** 31 runs zijn ook vergeleken met een veranderd programma (5 cycli meer of minder, een stap 2 °C hoger of 10 s langer). Alle veranderingen werden gevonden.

Een echte run met een storing zat er niet tussen; die situatie is alleen getest met verzonnen logs en één log dat tijdens de run is opgeslagen. Niet getest: een echte CSV van een PCR-machine of temperatuurlogger, gradiënten, Firefox en Safari.

## Bronnen

- Opbouw van `messages.log`: [qslib](https://github.com/cgevans/qslib). De code hier is los daarvan geschreven.
- Specificaties: [ProFlex](https://documents.thermofisher.com/TFS-Assets/LSG/manuals/MAN0007697.pdf) (tabel 10) en [Veriti](https://documents.thermofisher.com/TFS-Assets/LSG/manuals/MAN0018441_VeritiThermalCycler_UG.pdf) (test van het deksel).
- Testbestanden: Figshare [14977929](https://doi.org/10.6084/m9.figshare.14977929), [26362456](https://doi.org/10.6084/m9.figshare.26362456), [29533607](https://doi.org/10.6084/m9.figshare.29533607) en [30833918](https://doi.org/10.6084/m9.figshare.30833918), en twee testbestanden van qslib. Ze staan niet in deze repository.

## Voor ontwikkelaars

Het programma is JavaScript in één HTML-bestand, omdat het zo zonder installatie opent en de browser het internet kan blokkeren zodra er een bestand open is. Er zijn geen dependencies. `log.js` leest de bestanden, `zip.js` opent `.eds`, `calc.js` vergelijkt, `chart.js` tekent, `app.js` is de interface, `text.js` bevat de teksten en `example.js` het verzonnen voorbeeld. De bestanden die met `kit` beginnen zijn in elke tool uit [tool-starter](https://github.com/svgbml/tool-starter) hetzelfde.

```
node --test       # tests
node build.js     # maakt dist/Thermal-Cycler-Log-Reader.html
node look.js      # opent het programma in een browser en maakt schermafbeeldingen (heeft Playwright nodig)
```

Nieuwe versie uitbrengen: verhoog `version` in `tool.js` en start bij *Actions* de workflow *Release*. Die maakt de release en zet het programma op de branch `program`, waar de updater kijkt. De updater werkt alleen als de repository openbaar is.
