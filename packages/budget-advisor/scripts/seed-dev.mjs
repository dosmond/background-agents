// Prints SQL that fills a local Budget database with made-up data (see seed.mjs):
// `npm run seed:sql -w @open-inspect/budget-advisor > seed.sql`.
import { budgetSeedStatements } from "./seed.mjs";

console.log(budgetSeedStatements().join("\n"));
