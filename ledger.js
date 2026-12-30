const ACCOUNTS = [
  "cash_syp", "cash_usd", "sham_syp", "sham_usd",
  "receivable_syp", "receivable_usd", "payable_syp", "payable_usd"
];

function sumBalances(opening, postings) {
  const result = Object.fromEntries(ACCOUNTS.map(a => [a, Number(opening[a] || 0)]));
  for (const p of postings) {
    if (!Object.hasOwn(result, p.account)) throw new Error(`Unknown account: ${p.account}`);
    result[p.account] += Number(p.amount);
  }
  return result;
}

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error("Amount must be greater than zero");
  return n;
}

function cashAccount(currency, wallet = "cash") {
  const c = String(currency).toLowerCase();
  if (!["syp", "usd"].includes(c)) throw new Error("Currency must be SYP or USD");
  if (!["cash", "sham"].includes(wallet)) throw new Error("Unknown wallet");
  return `${wallet}_${c}`;
}

function makeSimplePosting({ amount, currency, wallet = "cash", direction }) {
  const n = money(amount);
  if (!["in", "out"].includes(direction)) throw new Error("Direction must be in or out");
  return [{ account: cashAccount(currency, wallet), amount: direction === "in" ? n : -n }];
}

function makeShamPosting({ amount, currency, direction }) {
  const n = money(amount);
  const c = String(currency).toLowerCase();
  if (!["syp", "usd"].includes(c)) throw new Error("Currency must be SYP or USD");
  if (!["customer_buys", "shop_buys"].includes(direction)) throw new Error("Invalid Sham Cash direction");
  // Customer buys Sham Cash: normal cash rises, Sham Cash falls.
  // Shop buys Sham Cash: normal cash falls, Sham Cash rises.
  const sign = direction === "customer_buys" ? 1 : -1;
  return [
    { account: `cash_${c}`, amount: sign * n },
    { account: `sham_${c}`, amount: -sign * n }
  ];
}

function makeLoanPosting({ amount, currency, direction }) {
  const n = money(amount);
  const c = String(currency).toLowerCase();
  if (!["syp", "usd"].includes(c)) throw new Error("Currency must be SYP or USD");
  const map = {
    lend: [{ account: `cash_${c}`, amount: -n }, { account: `receivable_${c}`, amount: n }],
    collect: [{ account: `cash_${c}`, amount: n }, { account: `receivable_${c}`, amount: -n }],
    borrow: [{ account: `cash_${c}`, amount: n }, { account: `payable_${c}`, amount: n }],
    repay: [{ account: `cash_${c}`, amount: -n }, { account: `payable_${c}`, amount: -n }]
  };
  if (!map[direction]) throw new Error("Invalid loan direction");
  return map[direction];
}

function makeExchangePosting({ fromAmount, fromCurrency, toAmount, toCurrency, fromWallet = "cash", toWallet = "cash" }) {
  const from = money(fromAmount), to = money(toAmount);
  const fromAccount = cashAccount(fromCurrency, fromWallet);
  const toAccount = cashAccount(toCurrency, toWallet);
  if (fromAccount === toAccount) throw new Error("Exchange accounts must be different");
  return [{ account: fromAccount, amount: -from }, { account: toAccount, amount: to }];
}

module.exports = {
  ACCOUNTS, sumBalances, makeSimplePosting, makeShamPosting,
  makeLoanPosting, makeExchangePosting
};