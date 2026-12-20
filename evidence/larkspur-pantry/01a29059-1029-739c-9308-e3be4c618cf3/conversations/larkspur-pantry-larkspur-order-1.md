# Discovery conversation: larkspur-pantry (order larkspur-order-1)

**[1] roisin (customer-care-lead)**
Q: The packing report is due Monday at 09:00. Which counts must it show for the kitchen (for example, boxes per meal, skipped, paused, and changed-address boxes), who receives it, and should a box whose skip or pause request is still awaiting a decision at 09:00 be packed, left out, or flagged separately?
A: Most tickets are skips, pauses and address changes; a few are complaints.

**[2] roisin (customer-care-lead)**
Q: Address changes: what is the latest Irish-time moment a customer can change their delivery address and still have Monday's box go to the new address, and if they write at 17:55 on Sunday, is the change applied to Monday's box, and does the desk need to re-check the new address against the delivery zone before it is accepted?
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[3] roisin (customer-care-lead)**
Q: For a missing or spoiled item claim, how many days after delivery can the customer still report it, and does the day count start at the delivery scan time or the Irish-time date on the order? What evidence must they supply before any refund, such as a photo of the item, the order number, or both, and does a spoiled-item claim need the same evidence as a missing-item claim? Give the exact numbers for example: a spoiled item reported on Wednesday for a Monday delivery.
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[4] roisin (customer-care-lead)**
Q: When a refund settlement fails during a payments brownout, for example an approved €12.00 refund on LP-48213 that the payment system rejects at Monday 10:00, how many automatic retries should the desk make, how many minutes apart should they be, and after the last failure should the ticket go to a person, or stay open with the customer told nothing new?
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[5] declan (kitchen-operations)**
Q: Allergy swaps depend on the declared allergen list, so I need to know which record is the source of truth. If a customer's subscription in the Orders system lists peanuts but the kitchen schedule shows no allergen for that same meal, or they disagree in another way, which system wins, and does the box desk refuse the swap or hold it for a kitchen person to check?
A: Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.

**[6] declan (kitchen-operations)**
Q: Our cutoffs are set in Irish local time, and the clocks change for daylight saving. If a Thursday-box customer asks to skip at 17:55 on the Sunday when the clocks go forward or back, does the Tuesday 18:00 cutoff stay at 18:00 local time that week, or is it fixed to a UTC instant, and which one does the kitchen pack to?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[7] declan (kitchen-operations)**
Q: The Monday 09:00 packing report is a scheduled job. Which exact fields must it contain for each delivery day (Tuesday, Thursday, Saturday), such as meal counts per meal, allergen flags per box, skips, pauses, swaps and replacements, and in what order should the lines be sorted? For example, if 14 Thursday boxes have a peanut allergy and 3 are swapped to a different meal, how should those numbers appear on the report?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[8] declan (kitchen-operations)**
Q: A customer reports a spoiled item in a Thursday box and sends a photo. Which details must the box desk record for the kitchen before any replacement is approved: the batch or lot code printed on the packaging, the use-by date, the packing date, or the photo? If a customer has no batch code on the packaging, can the replacement still go ahead, and who decides?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[9] tomas (account-manager)**
Q: A customer writes at Sunday 18:00 asking to skip next week's box. What is the exact cutoff for skips and pauses, is it measured in Irish time, and what happens to a request sent one minute after the cutoff?
A: About twenty office customers order every week.

**[10] tomas (account-manager)**
Q: You said about twenty office customers order every week, but I still need the cutoff itself. If a customer asks to skip at 18:05 on Sunday and the kitchen has not started packing, is the skip accepted, refused, or passed to a person, and what does the customer get told?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[11] tomas (account-manager)**
Q: For an office customer (id starting office-) refund or change waiting on your #office-orders approval, what happens if you don't reply: does it wait indefinitely, expire after a set number of hours, or go to Róisín? If it expires, what does the customer get told and does the box still ship?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[12] tomas (account-manager)**
Q: For an office customer, when you approve a refund, should the money go back to the card as a refund, or be credited to the company's invoice account? If it is an invoice account, what payment terms apply, for example 30 days, and does a credit reduce the next invoice or get paid out?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.
