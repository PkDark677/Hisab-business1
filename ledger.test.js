const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sumBalances, makeSimplePosting, makeShamPosting, makeLoanPosting,
  makeExchangePosting
} = require("../ledger");

test("customer buying Sham Cash moves normal cash up and Sham Cash down", () => {
  assert.deepEqual(makeShamPosting({amount:50000,currency:"syp",direction:"customer_buys"}), [
    {account:"cash_syp",amount:50000},{account:"sham_syp",amount:-50000}
  ]);
});
test("shop buying Sham Cash moves in the opposite direction", () => {
  assert.deepEqual(makeShamPosting({amount:20,currency:"usd",direction:"shop_buys"}), [
    {account:"cash_usd",amount:-20},{account:"sham_usd",amount:20}
  ]);
});
test("loan postings update cash and receivable", () => {
  assert.deepEqual(makeLoanPosting({amount:100,currency:"usd",direction:"lend"}), [
    {account:"cash_usd",amount:-100},{account:"receivable_usd",amount:100}
  ]);
});
test("borrow and repay update payable", () => {
  assert.deepEqual(makeLoanPosting({amount:75,currency:"syp",direction:"repay"}), [
    {account:"cash_syp",amount:-75},{account:"payable_syp",amount:-75}
  ]);
});
test("exchange debits source and credits destination", () => {
  assert.deepEqual(makeExchangePosting({fromAmount:10,fromCurrency:"usd",toAmount:150000, toCurrency:"syp"}), [
    {account:"cash_usd",amount:-10},{account:"cash_syp",amount:150000}
  ]);
});
test("balances are opening balances plus ledger postings", () => {
  const b=sumBalances({cash_syp:1000},[{account:"cash_syp",amount:-200},{account:"sham_usd",amount:4}]);
  assert.equal(b.cash_syp,800);assert.equal(b.sham_usd,4);
});
test("invalid amounts are rejected", () => {
  assert.throws(()=>makeSimplePosting({amount:-5,currency:"syp",direction:"in"}));
});