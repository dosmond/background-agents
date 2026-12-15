/** One SQL statement per entry that replaces everything in a Budget database with made-up data. */
export declare function budgetSeedStatements(now?: Date): string[];

/**
 * Claude's would-be decisions about the made-up recurring payments, to run after `runDetection`
 * has found them.
 */
export declare function budgetRecurringReviewStatements(now?: Date): string[];
