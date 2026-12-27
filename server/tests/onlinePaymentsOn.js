// For suites that test the Razorpay checkout, which is off by default. Import before anything else.
process.env.GUEST_ONLINE_PAYMENTS = 'on';
