# Smoke set

A small mock set for checking, end to end, that a running stack works. Everything in it is
made up: names, IDs and IBANs (the IBANs pass the checksum but use dummy account numbers).

```sh
pnpm smoke            # against http://localhost:3000; set API_URL for another stack
```

It signs up a throwaway account, then:

1. **Rates four eval contracts** through upload, the worker and the report, and compares
   each with its own `evals/cases/<id>/expected.json` (status and employee-view score):
   a clean one, one with problems, one that needs review and one that is rejected.
2. **Runs one wage check.** It reads five Qiwa PDFs (the mock hires in
   `packages/core/test/fixtures/hire-*.pdf`) with `POST /wage-checks/contract`, then checks
   them against `mudad-wage-file.csv` with `POST /wage-checks`.

It prints PASS or FAIL per check and exits 1 on any failure.

## The wage file

`mudad-wage-file.csv` follows the per-employee record of HRSD's
[WPS wage file specification](https://www.hrsd.gov.sa/sites/default/files/2017-06/WPS%20Wages%20File%20Technical%20Specification.pdf),
with its field tags as column names: `32B-AMT` (net), `59-ACC` (IBAN), `59-NAME`,
`57-BANK`, `70-DET`, `MOL-BAS` (basic), `MOL-HAL` (housing), `MOL-OEA` (other earnings),
`MOL-DED` (deductions), `MOL-ID` (national ID or iqama). Two differences from the bank file:
it is a CSV with a header row (the bank file is tab-separated, with a file header record
and no column names), and amounts use a decimal point, not a comma.

Deductions are the GOSI employee share for Saudis (9.75% of basic + housing); non-Saudis
have none.

| ID         | Name             | Planted case                                    | Expected                               |
| ---------- | ---------------- | ----------------------------------------------- | -------------------------------------- |
| 1000000101 | Abdulrahman Mock | Payroll matches the Qiwa contract               | Clean                                  |
| 1000000103 | Haya Example     | Basic paid 11,000, contract says 12,000         | `payroll_differs:basic`, `underpaid`   |
| 2000000104 | Mark Fixture     | Housing paid 0, contract says 1,500             | `payroll_differs:housing`, `underpaid` |
| 1000000108 | Ghada Stub       | Other earnings 1,000 above transport (overtime) | Clean: extra allowances are allowed    |
| 2000000109 | Tariq Dummy      | Has a Qiwa contract, missing from payroll       | `not_paid`                             |
| 1000000199 | Fahad Extra      | In payroll, no Qiwa contract                    | `no_contract`                          |
