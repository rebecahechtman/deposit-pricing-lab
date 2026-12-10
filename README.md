# Deposit Pricing Lab

An interactive study by Rebeca Hechtman comparing 16 U.S. bank holding companies and consumer lenders. The question is when a bank can match a peer’s average deposit rate while preserving its net interest margin. The filing-based break-even calculation gives the change in asset yield needed to reach a chosen target. Three hypothetical market-rate paths show how sensitive that decision is to funding and asset yields.

## Open the dashboard

The web edition opens on Home. For a dated offline copy, open Deposit_Pricing_Preview.html from the review package in Safari or Chrome. It includes the full dataset, model and scenario controls.

Home opens with the SoFi–Happen break-even point and puts it in context with the FDIC’s Q3 2026 industry finding and a comparison using the same Q2 and Q3 endpoints for each holding company. The FDIC reported a 7 bp rise in industry net interest margin to 3.39%. In the filing sample, 11 of 16 margins rose, four fell and one was flat. Twelve companies paid a higher rate on interest-bearing deposits, and eight of those twelve also widened their margin. The count uses each company once and compares unrounded values. The dates stay fixed to match the cited report as newer filings arrive. Expand the evidence to see every company and both filings, or open the six-lender funding comparison for SoFi, Happen, Ally Financial, Synchrony Financial, Bread Financial and Sallie Mae. The comparison uses their latest shared quarter and shows the effect of a 25 bp deposit-rate increase on each lender’s margin. [FDIC Quarterly Banking Profile, charts 3 and 4](https://www.fdic.gov/news/speeches/2026/fdic-quarterly-banking-profile-third-quarter-2026)

The homepage pairs the latest daily market quotes with eight quarters of average SOFR and two-year Treasury yields. The SoFi–Happen example uses their latest shared filing quarter, applies Happen’s rate to SoFi’s full interest-bearing deposit balance, and compares average margins and quarters at target under −100, flat and +100 bp market paths. Balances and the matched deposit rate stay fixed. The case link opens Pricing scenario with the same starting quarter, Happen as the sole peer and SoFi’s filing-based margin as the target. Its costs, margins and filing links update with the underlying data.

The top navigation opens separate pages for **Peers**, **Pricing scenario**, **History**, **Method & sources** and **About**. The selected bank, peer group and scenario settings carry across pages during a visit. History includes the quarterly model tests. About connects the November 23 class exercise to deposit pricing. A fixed-balance cost example sits beside a comparison of rate-model and no-change benchmark errors. About also includes a downloadable copy of this README.

The local server uses `/home`, `/peers`, `/scenario`, `/history`, `/method` and `/about`. GitHub Pages and the single-file preview use the same page names after `#/` so links to each section can be shared.

Choose a bank and a peer group in “Compare deposit rates.” The default is SoFi compared with all 15 other banks. The other presets cover the 10 largest by Q3 2026 consolidated assets and the six selected consumer lenders. The selected bank is always excluded. In “Choose my peers,” check the banks you want to include. Open the peer list for individual rates and filing links. Every bank has equal weight, and the comparison uses the latest quarter available for all selected banks.

The pricing scenario and historical chart follow the selected bank. “Use latest margin” restores the margin from its most recent filing.

In **Pricing scenario**, **Market-rate sensitivity** compares flat market rates with a 100 bp rise and a 100 bp fall over four quarters. Moving the slider to another amount adds the selected path to the comparison. Each row shows the highest constant deposit rate the bank can pay while meeting the margin target every quarter, how far the peer rate sits above or below that ceiling, the average margin if it matches, and how many quarters meet the target. The conclusion and table use unrounded figures and update in either pricing mode when you change the bank, peers, target or market path. With no comparable peer rate, the deposit-rate ceilings are still available.

The outlook begins with the latest usable bank quarter. Updated filing inputs, peer rates or quarterly market observations can change the results when the data load. A new daily market quote alone changes the market display. The modeled rate paths start from the filed quarter’s average benchmarks.

Beside the outlook, **One-quarter margin accuracy** shows the selected bank's average model error and the error from carrying its previous margin forward. Open **Explore the historical tests** to inspect individual quarters or compare all 16 banks. Both pricing modes show the same test because it evaluates the historical margin model.

## Scheduled updates on GitHub Pages

The Pages workflow checks all 16 lenders and both FRED series daily at 23:37 UTC. It also runs after a push to main and can be started from the Actions tab. A successful change recalculates the model and historical tests. When a source fails, the site keeps its last accepted figures, displays the source's check status under **Method & sources**, and flags the run for review. GitHub can delay scheduled runs.

For deployment, select **GitHub Actions** under **Settings → Pages** and set the repository Actions secret `SEC_USER_AGENT` to a project identifier and monitored SEC contact email. The workflow builds the site with `python3 scripts/build_pages.py` and checks the deployed page and data after publishing.

## Refresh the local research site

Run the following from the extracted project folder on macOS or Linux with Python 3.10+ and Node.js 18+. Replace the example address with your monitored SEC contact. The updater includes this value in its SEC request header. The updater sends no emails.

```sh
export SEC_USER_AGENT='Research project your-address@example.com'
python3 serve.py --port 8765
```

Open http://127.0.0.1:8765/ on that computer. While the private server runs, it checks all 16 bank histories and the FRED daily SOFR and two-year Treasury feeds at startup when due and every 24 hours thereafter. It retries unsuccessful sources after one hour. These checks run with the browser closed. **Method & sources → Check filing and market-data dates** shows the observations, status and last successful check for each source. To check all sources immediately and exit, run `python3 serve.py --refresh-once`.

SoFi and Happen use quarterly earnings exhibits. The other 14 banks use their consolidated average-balance tables in 10-Qs, selected fourth-quarter earnings supplements and 10-Ks. The importer verifies balances, interest flows, annualized rates and quarter continuity. When a bank lacks a usable quarterly table, the annual filing and the first three quarters can supply a reconstructed Q4. SLM requires the quarterly product-rate breakdown. A changed or incomplete table leaves that bank’s last accepted figures in place while other sources can advance.

On a change, the updater evaluates the historical accuracy check and four-quarter pricing scenarios for all 16 banks before atomically saving the accepted data in `data/updated/snapshot.json`. The local dashboard loads that snapshot and updates an open page. The original audited data remain in `data/`. The downloadable HTML works offline with its embedded observations. To create a fresh review copy after a successful update, run:

```sh
python3 scripts/build_preview.py --out review --zip
```

## Data

- The bank files in data/ contain consolidated quarterly averages and interest flows, in millions of U.S. dollars, plus reported annualized yields. Each record points to the SEC exhibit from which it was drawn. The initial review includes 15 consecutive quarters per bank from 2023 Q1 through 2026 Q3.
- Market history uses separate arithmetic means of the available daily Secured Overnight Financing Rate (SOFR) and two-year U.S. Treasury constant-maturity yield for each completed quarter. Each series retains the date of its latest available daily observation. Sources are linked in data/markets.json.
- SoFi's management comparison uses the separate twelve-month sensitivity table in its 10-Q. After a new period arrives, an older management benchmark is omitted.

## Calculations and interpretation

The model starts from the selected lender’s filing-based net interest margin. For Goldman Sachs and Morgan Stanley, the study calculates the margin by dividing annualized net interest income by average earning assets. It estimates the historical response of deposit and nondeposit funding costs to SOFR and the response of earning-asset yields to the two-year Treasury yield. Each regression uses quarter-to-quarter changes. The slope is regularized toward a stated prior and constrained to a range of zero to 1.5. An insufficient sample uses the prior. The priors, minimum sample, and penalty are in model.js.

The scenario holds average balances and their mix constant and moves both market benchmarks in four equal steps from the last filed quarter. Earnings are measured before provisions for credit losses, taxes, fees and operating expenses. The model does not estimate how many customers join or leave in response to a price change.

Let A denote average earning assets, D interest-bearing deposits, O other interest-bearing funding, and M0 the starting net interest margin. With annual rates measured in percentage points, the rate change that can be absorbed on the deposit book is:

    Maximum deposit rate = starting deposit rate
      + (M0 − target margin + change in asset yield − (O/A) × change in other funding rate) / (D/A)

A negative ceiling identifies a target that cannot be reached with a zero-or-higher deposit cost under the chosen assumptions. The four-quarter summary weights rates by time. The scenario path shows each quarter separately. The historical check estimates parameters on prior quarters, supplies the observed market movements in the evaluation quarter, and reports the typical absolute margin error next to the no-change benchmark. It evaluates how bank outcomes respond to a given rate path.

## Direct break-even sensitivity

In **Pricing scenario → Test the break-even point**, choose immediate, full-year changes to asset yield and the rate on other borrowing. The bank matches the selected peer deposit rate and holds all balances fixed. A market path is unnecessary for this calculation. Changes below are in basis points.

    Required change in asset yield = (target margin − starting margin, in bp)
      + (interest-bearing deposits / earning assets) × (peer rate − bank rate, in bp)
      + (other funding / earning assets) × change in other funding rate

The margin meets the target when the assumed asset-yield change reaches the required change. In Q3 2026, matching Happen costs SoFi $267.4 million annually. With other borrowing rates fixed, this requires about 44.5 bp in additional asset yield to preserve its 6.14% margin.

The separate market scenarios phase assumed benchmark changes in over four quarters. They use historical bank sensitivities to translate those paths into rates. The historical accuracy comparison under **History** shows how closely those sensitivities tracked past margins.

## Match peer average

In Pricing scenario, select **Match peer average**. The bank immediately pays the selected group's unrounded, equal-weighted rate on its full interest-bearing deposit balance for the next four quarters. The displayed peer observation and bank starting quarter can differ when filing dates diverge. Their dates appear separately.

Annual interest expense changes by average interest-bearing deposits multiplied by the difference between the peer rate and the bank’s latest rate, expressed as a decimal. This figure uses one full year and fixed balances. For each projected quarter, the model keeps the selected scenario's asset yield and other funding cost, replaces its modeled deposit rate with the peer rate, and computes net interest income and margin. The four-quarter margin weights quarters by their actual year fractions. The lowest quarterly ceiling is the highest constant deposit rate that meets the target every quarter. A negative ceiling means that even zero deposit interest would miss the target in that quarter.

For an independent filing check, select SoFi, Happen as the sole peer, a flat market-rate path and a 6.14% target. SoFi reported $48,610.970 million of average interest-bearing deposits at 3.07%, $60,083.602 million of average earning assets and a 6.14% margin. Happen reported a 3.62% deposit rate. Matching it therefore raises annual interest expense by $267.360335 million and brings margin to 5.6950%, roughly 44.5 basis points below target. [SoFi Q3 2026 earnings exhibit](https://www.sec.gov/Archives/edgar/data/1818874/000181887426000065/a2026q3earningsrelease.htm) · [Happen Q3 2026 earnings exhibit](https://www.sec.gov/Archives/edgar/data/1409970/000140997026000198/q326exhibit991er.htm)

## Reproduce the checks

Each bank's first test requires three prior quarterly changes with matching bank and market data. With each additional quarter, the model refits on earlier changes, holds the prior balance sheet fixed, and estimates the next margin using the quarter's observed SOFR and two-year Treasury moves. A missing market observation rules out a test across that gap. We construct the **no-change benchmark** by taking each bank’s previous-quarter net interest margin from the filing data and using that exact value as the estimate for the next quarter. We use the reported margin when available and calculate it from filing inputs for Goldman Sachs, Morgan Stanley and reconstructed fourth quarters. We calculate each method’s score by averaging its absolute differences from the actual margins, in basis points. Lower scores indicate closer estimates. Scores recalculate whenever the dashboard loads updated histories.

In the saved panel, the 11 test quarters per bank run from Q1 2024 through Q3 2026. SoFi averaged 9.9 bp of error with the rate model and 14.5 bp with the no-change benchmark. The benchmark gave the lower average error at each of the other 15 banks. Across those 15 banks, weighted equally, mean absolute error was 23.7 bp for the rate model and 15.3 bp for the no-change benchmark, a gap of 8.4 bp. The rate model’s error ranged from 7.1 bp at PNC to 71.9 bp at Bread Financial. The test uses the stored filing histories, including reconstructed fourth quarters. It measures one-quarter sensitivity conditional on realized market rates. The four-quarter scenario depends separately on the assumed rate path and balance sheet.

With Node.js 18 or newer, run:

```sh
node scripts/check-model.cjs
```

The checks cover the flat-rate reconciliation, tighter margin targets, the dollar value of the rate ceiling, historical validation timing, and behavior with limited historical data. Run `python3 tests/test_refresh.py` to replay source changes and failures privately using the included filing evidence. Company refreshers and the market series importer are in scripts/.
