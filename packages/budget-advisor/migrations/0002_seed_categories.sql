-- Starting categories and their mapping from Plaid's personal finance category taxonomy (v2,
-- https://plaid.com/documents/pfc-taxonomy-all.csv). Every primary category is mapped, so any
-- detailed category Plaid adds later still resolves through its primary.

INSERT INTO categories (id, name, is_income) VALUES
  ('income', 'Income', 1),
  ('groceries', 'Groceries', 0),
  ('dining', 'Dining and drinks', 0),
  ('housing', 'Housing', 0),
  ('utilities', 'Utilities', 0),
  ('transport', 'Transportation', 0),
  ('travel', 'Travel', 0),
  ('shopping', 'Shopping', 0),
  ('home', 'Home improvement', 0),
  ('health', 'Health', 0),
  ('personal-care', 'Personal care', 0),
  ('entertainment', 'Entertainment', 0),
  ('services', 'Services', 0),
  ('insurance', 'Insurance', 0),
  ('government', 'Taxes, government and giving', 0),
  ('fees', 'Bank fees and interest', 0),
  ('debt', 'Debt payments', 0),
  ('transfers', 'Transfers', 0),
  ('other', 'Other', 0),
  ('uncategorised', 'Uncategorised', 0);

INSERT INTO plaid_category_map (plaid_category, category_id) VALUES
  -- Primary categories.
  ('INCOME', 'income'),
  ('LOAN_DISBURSEMENTS', 'transfers'),
  ('LOAN_PAYMENTS', 'debt'),
  ('TRANSFER_IN', 'transfers'),
  ('TRANSFER_OUT', 'transfers'),
  ('BANK_FEES', 'fees'),
  ('ENTERTAINMENT', 'entertainment'),
  ('FOOD_AND_DRINK', 'dining'),
  ('GENERAL_MERCHANDISE', 'shopping'),
  ('HOME_IMPROVEMENT', 'home'),
  ('MEDICAL', 'health'),
  ('PERSONAL_CARE', 'personal-care'),
  ('GENERAL_SERVICES', 'services'),
  ('GOVERNMENT_AND_NON_PROFIT', 'government'),
  ('TRANSPORTATION', 'transport'),
  ('TRAVEL', 'travel'),
  ('RENT_AND_UTILITIES', 'utilities'),
  ('OTHER', 'other'),
  -- Detailed categories that belong somewhere other than their primary's category.
  ('FOOD_AND_DRINK_GROCERIES', 'groceries'),
  ('RENT_AND_UTILITIES_RENT', 'housing'),
  ('LOAN_PAYMENTS_MORTGAGE_PAYMENT', 'housing'),
  ('GENERAL_SERVICES_INSURANCE', 'insurance');
