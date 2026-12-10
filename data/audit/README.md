# Deposit-Pricing Dashboard | Step 1 data audit

The data cover 16 U.S. holding companies from 2023 Q1 through 2026 Q3. Each bank has 15 complete observations. The peer measure is the annualized portfolio rate on average interest-bearing deposits at the consolidated company. This measures what the bank paid across its deposit book. An advertised savings APY answers a different question.

## Coverage

The ten largest U.S. bank holding companies in the September 2026 consolidated-assets ranking are JPMorgan Chase, Bank of America, Citigroup, Wells Fargo, Goldman Sachs, Morgan Stanley, U.S. Bancorp, Capital One, PNC and Truist. The six selected consumer lenders are SoFi, Happen (formerly LendingClub), Ally, Synchrony, Bread Financial and SLM Corporation (Sallie Mae). The cohort is fixed at Q3 2026 for the historical panel. The consumer group is a selected comparison set.

Sources for the cohort are the [Q3 2026 FR Y-9C ranking](https://www.bankregreports.com/holding-companies/) and the [FFIEC National Information Center](https://www.ffiec.gov/npw/Institution/TopHoldings). Sources for the financial data are the bank-specific EDGAR filings and earnings exhibits linked in each record.

## Read the data

Open `bank_quarters.csv` for the full panel. Filter by bank and period. Each row includes a public filing link, the extraction method, any additional filings needed to reproduce the row and bank-specific notes. The 16 JSON files in the parent data folder contain the bank histories for the dashboard. The interactive preview uses all 16 bank histories.

| Field | Definition |
| --- | --- |
| assets | Average interest-earning assets, USD millions. |
| deposits | Average interest-bearing deposits, USD millions. |
| otherFunding | Average interest-bearing liabilities less average interest-bearing deposits, USD millions. |
| interestIncome, depositExpense, interestExpense, nii | Interest income, deposit interest expense, total interest expense and net interest income for the quarter, USD millions, using the disclosed average-balance table basis. |
| assetYield, depositRate, nim | Annualized earning-asset yield, rate paid on interest-bearing deposits, and net interest margin in percent. A value of 3.07 means 3.07%. |
| expenseImpliedDepositRate | Quarterly deposit interest expense divided by average interest-bearing deposits, annualized using calendar days. This provides a cross-check on the reported rate. |
| otherFundingRate | Quarterly interest expense outside deposits divided by average other interest-bearing funding, annualized using calendar days. |
| method | “Filed quarter” uses that quarter's balance/yield table. Some individual rates within those rows are calculated from filing inputs as described in the notes. “Calculated Q4” identifies a quarter reconstructed from full-year and interim filings. |

## Fourth quarters

207 observations use quarterly filing tables. The remaining 33 fourth quarters use the full year and the three earlier quarters. For an interest flow, subtract the three quarterly amounts from the annual amount. For an average balance, multiply the full-year average by the number of days in the year, subtract each earlier quarterly average multiplied by the days in that quarter, and divide by the days in Q4. Divide Q4 flows by their corresponding average balances and annualize using actual calendar days. Each reconstructed row links to all four filings. The annual inputs are in `annual_inputs.csv`.

Reconstructed figures are estimates. Published rounding, differences in day-count convention, monthly averaging at some subsidiaries and year-end reclassifications can affect them. In `q4_cross_checks.csv`, separately published quarterly deposit rates for JPMorgan Chase, Citigroup and PNC agree with the reconstructions to within one basis point in each of the nine checks. The other reconstructions were checked against the source arithmetic. For future historical testing, a reconstructed fourth quarter becomes available when the annual input is published.

## Comparability

- Use the consolidated U.S. and non-U.S. interest-bearing total where a company breaks out both geographies. For JPMorgan Chase in Q3 2026 the global interest-bearing rate was 2.18%, the U.S.-office interest-bearing rate was 1.98%, and the rate across all deposits including noninterest-bearing balances was 1.67%. Only 2.18% enters this panel's peer calculation. Bank of America likewise uses the total across U.S. and non-U.S. offices. Morgan Stanley describes its deposit balances as primarily U.S.
- Bread Financial combines consumer and wholesale interest-bearing deposits. Sallie Mae's portfolio rate weights the disclosed brokered and retail/other deposit rates by their respective average balances in every quarter. The CSV separately shows the expense-implied rate. The two can differ by roughly 10–13 basis points in some earlier SLM quarters.
- JPMorgan Chase, Bank of America, Citi, Wells Fargo, U.S. Bancorp, PNC and Truist use the taxable-equivalent presentation for the earnings/margin side. Goldman Sachs and Morgan Stanley use calculated NIM from net interest income and average earning assets. Morgan Stanley's separately reported interest-rate spread is a different measure. Ally's reported margin includes its automotive operating lease activity. Interpret the target margin within the selected bank's reporting basis.
- Large balance-sheet changes can affect historical comparisons. A newly acquired deposit portfolio can change the average rate even when individual account prices stay constant. Portfolio rates alone do not measure customer attrition or the rate required to win new business.

## Sources and checks

`filing_table_rows.csv` retains the source labels and numeric columns used for the additional banks. A filing can report several periods in the same row. Use its column headers to identify the period. `original_bank_deposit_checks.csv` records the independent filing match for average deposit balance and deposit rate for all 30 existing SoFi and Happen quarters.

`fred_daily.csv` contains the daily observations used for the 15 complete quarters. Blank cells represent missing observations for that series. `market_quarters.csv` gives each series' arithmetic mean and separate observation count. Both the count and mean were compared with the existing market history in all 15 quarters. [FRED SOFR](https://fred.stlouisfed.org/series/SOFR) · [FRED two-year Treasury yield](https://fred.stlouisfed.org/series/DGS2)

From the extracted `project/` folder, run `python3 scripts/verify_bank_history.py` to verify the bank files against the panel, recalculate Q4 estimates and FRED averages, and check funding, income and source consistency.
