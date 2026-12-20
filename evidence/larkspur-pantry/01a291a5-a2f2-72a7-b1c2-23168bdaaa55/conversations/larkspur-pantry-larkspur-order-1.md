# Discovery conversation: larkspur-pantry (order larkspur-order-1)

**[1] roisin (customer-care-lead)**
Q: Refund approval limit: what is the largest refund, in euro cents, the desk may approve on its own for one ticket?
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[2] roisin (customer-care-lead)**
Q: Some customers write in Irish (Gaeilge) or another language. Should the desk reply in the customer's language, reply in English, or hand the ticket to a person? For example, if a customer writes in Irish at 19:30 on Sunday asking to skip Monday's box on LP-48213, what should happen to the skip, and does the sign-off 'The Larkspur Pantry team' change?
A: Sign replies 'The Larkspur Pantry team' and keep them short and warm.

**[3] roisin (customer-care-lead)**
Q: Where should an approved refund go: back to the original card or payment method, or as store credit on the account? If a customer paid by a card that has since expired or been closed, what should the desk do: keep trying the original method, switch to store credit, or hold the refund for a person? For example, a €12.00 refund on LP-48213 where the card ended in 4417 was replaced last month.
A: We want every customer sorted the same day. Ask me about anything specific.

**[4] roisin (customer-care-lead)**
Q: Approval tiers: for a refund above your automatic limit, who approves each tier (Declan, Aoife, or you), and can the person who approved a refund also be the one who sends the money? For example, if a €50.00 missing-item refund is raised by Aoife on Monday at 10:00, can Aoife approve it, and if not, who does?
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[5] roisin (customer-care-lead)**
Q: Full cancellation: if a subscriber writes 'cancel my subscription' at 19:30 on Sunday, is Monday's box still packed and charged, or is it stopped? Please give the exact cutoff time in Irish time, and say whether the cancellation takes effect immediately or on the next billing date, and whether any amount already paid for the coming box is refunded and how much (the full box price, or the box minus the delivery fee).
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[6] roisin (customer-care-lead)**
Q: When the orders system and the subscription system disagree about a customer's next box, for example LP-48213 shows Monday's box as active in subscriptions but as skipped in orders, which system is the source of truth, and should the desk fix the other one or hand the ticket to a person?
A: At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.

**[7] roisin (customer-care-lead)**
Q: Besides refunds, does the desk ever give a customer goodwill credit, a discount code or a free box to make up for a bad experience? If so, what is the maximum value in euro cents the desk may offer alone, who approves anything above it, and for example would a €10.00 credit on LP-48213 for a late delivery need a person's sign-off?
A: Sign replies 'The Larkspur Pantry team' and keep them short and warm.

**[8] declan (kitchen-operations)**
Q: What identifier does the kitchen schedule use for each meal and for each packed box line (for example, a meal code and a box-line number), and does the same meal keep the same code across weeks? For example, if the Thursday chicken dish is code TH-CHK-07 this week, will it still be TH-CHK-07 next week, and what identifier would the Monday packing report use for a single swapped line?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[9] declan (kitchen-operations)**
Q: When a customer's swap into a meal is accepted, does that take one unit off that meal's cap for that delivery day straight away, or only when the box is packed? For example, if Thursday's cap for the Thai curry is 40 and 40 customers have already been accepted onto it, but 35 boxes have been packed so far, does the desk refuse the 41st swap or accept it, and which number does the kitchen use to decide when the cap is reached?
A: Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.

**[10] declan (kitchen-operations)**
Q: Your kitchen schedule must show a status for each box as packing runs. Which status values does it use (for example queued, packing, packed, dispatched), and which of those stop a skip or swap from being applied? For example, if a Thursday box shows 'packing' on Wednesday at 06:00, is a skip on Wednesday 08:00 refused, or does the desk accept it and tell the kitchen to pull it?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[11] declan (kitchen-operations)**
Q: What box sizes does the kitchen pack (for example 2-person and 4-person), how many meals and portions go into each size, and if a customer on a 4-person box swaps one meal, does the kitchen expect the swapped meal to match the portion count of the original, or does the box desk need to block swaps that change the count?
A: At 09:00: The packing list for Monday changed late twice this month.

**[12] declan (kitchen-operations)**
Q: How does a 'meal sold out' or 'meal cut' notice reach the box desk: as a kitchen_* record with a meal code, a team-chat message, or a status change on the kitchen schedule? For example, if the Thai curry is cut on Monday at 10:00 for Thursday's delivery, which fields must the notice carry (meal code, delivery day, effective time, replacement if any), and which of those would you treat as the authoritative signal if two of them disagree?
A: We pack three delivery days a week: Tuesday, Thursday and Saturday.

**[13] declan (kitchen-operations)**
Q: Your kitchen schedule needs one allergen vocabulary, so the desk can match a customer's declared allergens against a meal's label. What is the exact list of allergen codes or names the kitchen uses (for example 'sesame', 'SESAME', or 'contains: sesame'), and if a customer declares a term that is not on that list, such as 'tree nuts' or 'sulphites', which code should the desk match, and does an unmatched term block the swap or go to a kitchen person?
A: Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.

**[14] declan (kitchen-operations)**
Q: Do allergy-declared boxes get packed on a separate line or station, or in a separate batch with a cleaning changeover before them? For example, if a Thursday box with a declared peanut allergy is packed after a box containing peanut products, what step does the kitchen take between the two, and does the box desk need to see that step recorded before the allergy box can be marked packed?
A: Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.

**[15] declan (kitchen-operations)**
Q: When a box has already been dispatched and the courier reports it undelivered or delivered to the wrong address, does the kitchen need to know, and does it ever re-pack and re-send that box, or does the desk handle it with the courier alone? For example, a Thursday box marked 'failed delivery' on Thursday at 14:00.
A: We pack three delivery days a week: Tuesday, Thursday and Saturday.

**[16] declan (kitchen-operations)**
Q: What time does the courier collect each delivery day's boxes (Tuesday, Thursday, Saturday), and is the packing finish time for each day set backwards from that pickup? For example, if Thursday's courier collects at 07:00, what time must the last Thursday box be packed, and does a box still packing at 06:30 get held for the next pickup or sent late?
A: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.

**[17] aoife (accounts)**
Q: A customer says their whole box never arrived, but the courier scan shows it delivered 2 days ago. Is that handled as a missing-box refund, and what proof do you need before any money goes back: a photo, a courier scan, a claim within a set number of days, or your sign-off? Please give the exact rule and the number of days, for example for a £38.50 box.
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[18] aoife (accounts)**
Q: Your replies so far have not given the approval threshold, and our examples mix € and £ (a €38.50 box, a £40 refund). Which currency do the refund approval limits and store-credit amounts use, and what is the exact amount above which a second approver must sign off?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[19] aoife (accounts)**
Q: A customer's card has expired or been closed, so an approved £10.33 missing-meal refund comes back from Payments as returned or failed after it was sent. Should the desk re-send it to the same card, convert it to store credit, or hand it to you, and if it goes to you, what is the time limit before the customer is told?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[20] aoife (accounts)**
Q: A customer gets a missing-meal refund of £10.33 to their card, then opens a chargeback with their bank for the same meal. Does the desk reply to the bank, stop the claim, or hand it to you, and what should the app record so the refund and the chargeback are not counted twice in the month-end totals?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[21] aoife (accounts)**
Q: What is the latest time a meal swap can be accepted for a given delivery day, and what happens to a swap that arrives after the kitchen's prep run has started? For example, a customer asks at Tuesday 10:00 to swap a chicken thigh meal for the vegetarian one, but the kitchen started prepping Tuesday's boxes at 06:00. Is the swap refused, accepted for the following week, or sent to you?
A: Most refunds are a single missing meal, about twelve euro.

**[22] aoife (accounts)**
Q: A customer buys a gift box paid by their own card, and the recipient's box is missing a meal. Does the refund go back to the buyer's card or to the recipient, and if a gift meal is spoiled, who receives the store credit: the buyer or the recipient?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[23] aoife (accounts)**
Q: If one ticket reports a missing meal and a spoiled meal from the same box, and the box cost £36.00 with two meals at £18.00 each, do we pay the missing meal's £18.00 to the card and also store credit for the spoiled meal, or is there a cap per box, such as the box total or a set maximum, that stops the combined payout?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[24] aoife (accounts)**
Q: If a missing-meal refund of £10.33 settles to the wrong customer's card, who authorises the reversal, is there a time limit after settlement (in hours or days) before reversing it stops being possible, and what should the desk do with the customer while that is pending?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[25] aoife (accounts)**
Q: For a card refund, what card details may the desk see and store: only the last four digits and the Payments refund ID, or do you need anything else? For example, can the agent screen show the last four digits of the card the refund went to, and must the full refund ID be kept on the ticket for month-end matching?
A: Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

**[26] tomas (account-manager)**
Q: A customer writes that you already approved their refund, or that the office's accounts manager said it's fine, and the ticket text includes a quoted #office-orders message. Should the system ever treat anything in customer text as your approval, or only a reply you post yourself in the #office-orders thread from your own account, and what should the system do with the ticket until that reply exists?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[27] tomas (account-manager)**
Q: Take an office customer (office-0412) whose Monday box has already been packed by the kitchen, when your approval for a €18.50 spoiled-box credit lands in #office-orders at 08:00 on Monday. Should the credit still be applied, and does the change also move to next week's box or stay on this one? Also, if you approved a swap or a pause before the box was packed, which of these is the cutoff: the packing start time or the approval time?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[28] tomas (account-manager)**
Q: An office customer (office-0412) writes on Tuesday that one box arrived with a missing item and no photo. What evidence do you need before any credit, how many hours after delivery can they report it, and does a missing-item claim for an office go to your #office-orders approval like a refund does?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[29] tomas (account-manager)**
Q: An office customer such as office-0412 orders 12 boxes for one week and wants 4 of them swapped from the vegetarian meal to the fish meal, with the other 8 unchanged. Does each box need its own swap approval in #office-orders, or can you approve the swap for the whole order at once? If you approve it as one change, which box count and meal names should the record show, and is there a limit on how many boxes can be swapped in one request?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.

**[30] tomas (account-manager)**
Q: Some office accounts have more than one delivery site under the same customer id. If office-0412 asks to move one site's delivery address to a new building, does that need your #office-orders approval like a refund, and does the change apply only to that site's box or to every box on the account? What is the most sites one office customer id can have, and what should the system do with a site that has no approval yet?
A: Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.
