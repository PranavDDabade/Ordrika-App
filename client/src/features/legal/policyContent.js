/**
 * DRAFT texts. They describe what CafeFlow does today and mark every open decision in [brackets].
 * A lawyer has to review them before CafeFlow is sold. When the wording changes in a way that
 * matters, raise the version in utils/policies.js (browser and server copy) so owners are asked again.
 */
export const EFFECTIVE_DATE = '28 December 2026';
export const LAST_UPDATED = '28 December 2026';

export const POLICY_CONTENT = {
  terms: {
    summary: 'The agreement between CafeFlow and the cafe that uses it.',
    sections: [
      ['Who this is between', [
        'These terms are between [CafeFlow’s legal business name and registered address] (“CafeFlow”) and the business that opens a cafe account (“the cafe”). The person who opens the account confirms that they may act for the cafe.',
        'Guests who order at a table buy from the cafe, not from CafeFlow.',
      ]],
      ['What CafeFlow provides', [
        'CafeFlow is software for QR ordering, kitchen and waiter screens, bills, reports and staff accounts. The features depend on the plan the cafe chose.',
        'CafeFlow needs an internet connection. The cafe should keep a way to take orders by hand for the times the internet or CafeFlow is not available.',
      ]],
      ['The cafe’s responsibilities', [
        'The cafe is responsible for its menu, prices, allergy information, food, service, taxes, licences and everything it promises its guests.',
        'The cafe checks that its GSTIN, tax rate and invoice settings are right. CafeFlow calculates with the settings the cafe enters and does not give tax advice.',
        'The cafe keeps its passwords safe, gives each staff member their own account and removes people who leave.',
      ]],
      ['Payments from guests', [
        'Cash, card and UPI payments go straight to the cafe. Staff confirm them in CafeFlow, and the cafe is responsible for checking that the money arrived.',
        'Online payments by guests, where they are turned on, are handled by Razorpay under its own terms. [Describe who receives and settles this money.]',
      ]],
      ['Fair use', [
        'The cafe may not use CafeFlow for anything illegal, try to reach another cafe’s data, disturb the service or resell it without written permission.',
      ]],
      ['Availability and changes', [
        '[State the promised availability and support hours, or that there is no guaranteed availability.] CafeFlow may improve or change features. If a change takes away something important the cafe paid for, CafeFlow tells the cafe in advance.',
      ]],
      ['Responsibility and limits', [
        '[A lawyer must write this section: what CafeFlow is liable for, any upper limit, and what cannot be limited under Indian law.]',
      ]],
      ['Ending the agreement', [
        'The cafe can stop using CafeFlow at any time. CafeFlow can suspend an account that breaks these terms, does harm or is not paid for, and explains why.',
        'After the end, the cafe can ask for a copy of its records for [number] days.',
      ]],
      ['Law and disputes', ['Indian law applies. Courts in [city] decide disputes. [Confirm with a lawyer.]']],
      ['Changes to these terms', [
        'When these terms change in a way that matters, CafeFlow asks the cafe owner to read and accept the new version.',
      ]],
    ],
  },
  privacy: {
    summary: 'What CafeFlow stores about cafe owners, staff and guests, and why.',
    sections: [
      ['Who decides about the data', [
        'For owner and staff accounts, CafeFlow decides why and how the data is used. For guests’ details, the cafe decides and CafeFlow works for the cafe. Guests can read the cafe’s own notice while ordering.',
      ]],
      ['Data about owners and staff', [
        'Name, email address, role, cafe, password (stored only as a protected code), sign-in times and a record of important actions such as refunds and setting changes.',
      ]],
      ['Data about guests', [
        'Orders, bills, notes, ratings and, only if the guest types them, a name and mobile number. Phones that join a table get a random key, not the guest’s identity.',
        'Guests can ask the cafe to delete their name and number. Amounts and invoices stay, because the cafe has to keep its accounts.',
      ]],
      ['Payment data', [
        'CafeFlow never receives or stores card numbers or UPI PINs. Razorpay handles them. CafeFlow keeps the amount, the time, the status and Razorpay’s reference.',
      ]],
      ['Agreement records', [
        'When an owner accepts a policy, CafeFlow stores who accepted which version, for which cafe, when, and whether it was at sign-up or after an update.',
      ]],
      ['Who else handles data', [
        'Companies that run parts of the service: hosting and database [provider and country], email [provider], payments (Razorpay), and WhatsApp or SMS where a cafe turns it on [provider]. CafeFlow does not sell personal data.',
      ]],
      ['How long it is kept', [
        'Order and payment records: [period needed for tax and accounts]. Staff accounts: until removed, then [period]. Backups: [period].',
      ]],
      ['Security', [
        'Connections are encrypted, passwords are protected, each cafe’s data is kept apart and access is limited by role. No system is perfectly safe. If a leak affects someone, CafeFlow informs them and the authorities as the law requires.',
      ]],
      ['Your rights and contact', [
        'You can ask to see, correct or delete your data, take back consent and complain. Write to [grievance officer’s name, email and address]. [A lawyer must check this section against the Digital Personal Data Protection Act, 2023 and its rules.]',
      ]],
    ],
  },
  refunds: {
    summary: 'What happens to the money when a subscription or an order is cancelled.',
    sections: [
      ['Two different kinds of payment', [
        'This policy covers what a cafe pays CafeFlow for its subscription. Money a guest pays for food is refunded by the cafe, which decides about it.',
      ]],
      ['Free trial', ['The trial costs nothing and needs no payment details, so there is nothing to refund.']],
      ['Cancelling a subscription', [
        'The owner can cancel in CafeFlow under Subscription. The cafe keeps full use until the end of the period it already paid for. Nothing is charged after that, because CafeFlow never charges automatically.',
      ]],
      ['Refunds of subscription payments', [
        '[Decide and state: whether unused time is refunded, within how many days a request must be made, and any exceptions.]',
        'A payment that was taken twice, or taken without the subscription starting, is given back in full.',
      ]],
      ['How a refund is made', [
        'Refunds go back to the payment method that was used. The bank or card company usually needs [5 to 7] working days. Write to [support email] with the payment date and amount.',
      ]],
      ['Refunds for guests', [
        'A guest who wants money back asks the cafe’s staff. When an online order is cancelled in CafeFlow, the refund is sent to Razorpay for the same payment. For cash, card and UPI at the counter, staff give the money back and record it.',
      ]],
    ],
  },
  billing: {
    summary: 'How trials, plans, renewals and the days after an expiry work.',
    sections: [
      ['Trial', [
        'A new cafe can start with a free trial. The length is shown at sign-up. One email address gets one trial.',
      ]],
      ['Plans and prices', [
        'Plans are paid monthly or yearly in advance, in Indian rupees. The checkout shows the amount, the start and the end before you pay. [State whether prices include GST and how CafeFlow’s own tax invoice is sent.]',
      ]],
      ['No automatic charges', [
        'Each payment is made once, by the owner, through Razorpay. CafeFlow does not save a card and does not renew by itself. Reminders appear in CafeFlow before the period ends.',
      ]],
      ['Renewing and changing plans', [
        'Renewing early adds the new period after the current one, so no day is lost. When you change to another plan, the unused value of the current plan adds days to the new one.',
      ]],
      ['When a period ends', [
        'Everything keeps working for a few extra days (normally 3). The remaining days are shown on every work screen.',
        'After those days, no new orders can be taken. Orders already placed can still be cooked, served, billed and refunded, and records can still be read.',
        'If you renew after the period ended, the new period starts on the day you pay.',
      ]],
      ['Failed payments', [
        'A subscription starts only after Razorpay confirms the payment. If a payment fails, nothing changes and you can try again.',
      ]],
      ['Price changes', ['CafeFlow tells owners about a new price at least [30] days ahead. It never changes a period that is already paid.']],
      ['Questions', ['Write to [support email]. Include your cafe’s name and the payment date.']],
    ],
  },
};
