var assert = require('assert');
var config = require('../config');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');
var store = require('../lib/store');

function closeTo(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.001, message || (actual + ' != ' + expected));
}

var db = store.read();
var reconciliation = reports.getGstReconciliation(db);
assert.strictEqual(reconciliation.totalChecked, 8, 'checks all eight seeded invoices');
assert.strictEqual(reconciliation.mismatchCount, 0, 'all seeded invoices match checkout');
assert.strictEqual(reconciliation.totalDelta, 0, 'seeded invoice delta is zero');

db.orders.forEach(function (order) {
  var figures = invoice.computeInvoiceFigures(order);
  closeTo(figures.subtotal, order.subtotal, 'order #' + order.id + ' subtotal');
  closeTo(figures.discount, order.discount, 'order #' + order.id + ' discount');
  closeTo(figures.tax, order.tax, 'order #' + order.id + ' tax');
  closeTo(figures.total, order.total, 'order #' + order.id + ' total');
  closeTo(figures.rows.reduce(function (sum, row) { return sum + row.lineDiscount; }, 0), order.discount,
    'order #' + order.id + ' line discounts add up to the coupon discount');
  closeTo(figures.rows.reduce(function (sum, row) { return sum + row.lineTax; }, 0), order.tax,
    'order #' + order.id + ' line GST adds up to recorded GST');
  closeTo(figures.rows.reduce(function (sum, row) { return sum + row.net; }, 0), order.total,
    'order #' + order.id + ' line net amounts add up to the invoice total');
});

var expiredCouponOrder = {
  id: 9001,
  coupon: 'DIWALI20',
  items: [{ name: 'Rice', price: 1000, qty: 1, hsn: '1006' }],
  subtotal: 1000,
  discount: 200,
  tax: 40,
  total: 840
};
var expiredCouponFigures = invoice.computeInvoiceFigures(expiredCouponOrder);
closeTo(expiredCouponFigures.discount, 200, 'preserves the discount charged when the coupon was active');
closeTo(expiredCouponFigures.tax, 40, 'computes fallback legacy line GST using the saved discount');
closeTo(expiredCouponFigures.total, 840, 'preserves the historical charged total');
closeTo(expiredCouponFigures.rows[0].lineDiscount, 200, 'allocates the saved historical discount to line items');

var snapshotOrder = {
  id: 9002,
  coupon: 'WELCOME',
  items: [{
    name: 'Rice', price: 100, qty: 2, hsn: '1006', gstRate: 0.05,
    lineGross: 200, lineDiscount: 25, lineTaxable: 175, lineTax: 8.75, lineNet: 183.75
  }],
  subtotal: 200,
  discount: 25,
  tax: 8.75,
  total: 183.75
};
var previousSlab = config.tax.hsnSlabs['1006'];
var previousCoupon = config.coupons.WELCOME;
try {
  config.tax.hsnSlabs['1006'] = 18;
  config.coupons.WELCOME = { type: 'percent', value: 99, active: false };
  var snapshotFigures = invoice.computeInvoiceFigures(snapshotOrder);
  closeTo(snapshotFigures.discount, 25, 'keeps the coupon discount snapshot after coupon changes');
  closeTo(snapshotFigures.tax, 8.75, 'keeps the recorded GST after HSN slab changes');
  closeTo(snapshotFigures.total, 183.75, 'keeps the recorded total after pricing configuration changes');
  assert.strictEqual(snapshotFigures.rows[0].gstPercent, 5, 'uses the order line GST-rate snapshot');
  closeTo(snapshotFigures.rows[0].lineTax, 8.75, 'uses the order line tax snapshot');
} finally {
  config.tax.hsnSlabs['1006'] = previousSlab;
  config.coupons.WELCOME = previousCoupon;
}

var fallbackFigures = invoice.computeInvoiceFigures({
  items: [{ name: 'Rice', price: 1000, qty: 1, hsn: '1006' }],
  coupon: 'SAVE10'
});
closeTo(fallbackFigures.discount, 100, 'calculates a coupon for orders without stored totals');
closeTo(fallbackFigures.tax, 45, 'calculates tax on the post-discount taxable amount');
closeTo(fallbackFigures.total, 945, 'calculates totals when stored order figures are absent');

var renderedInvoice = invoice.render(db.orders.filter(function (order) { return order.id === 1003; })[0]);
assert.ok(renderedInvoice.indexOf('Coupon Discount</th>') !== -1, 'invoice shows a line-level coupon discount column');
assert.ok(renderedInvoice.indexOf('Taxable Value</th>') !== -1, 'invoice shows each line taxable value');

console.log('Invoice QA passed: 8 seeded orders, historical coupons, saved GST snapshots, and fallback calculations.');
