# WhatsApp notification templates

Submit each template to Meta for approval in **both** `en` and `hi` with the exact name below
(category: Utility). Body parameters are filled by `templateParameters()` in
`packages/shared/src/notifications.ts`, in this order. Hindi texts must be reviewed by a native speaker.

| Template               | Parameters                                                                        |
| ---------------------- | --------------------------------------------------------------------------------- |
| `booking_confirmed`    | {{1}} name, {{2}} court, {{3}} date, {{4}} time, {{5}} check-in code              |
| `booking_reminder`     | {{1}} name, {{2}} court, {{3}} time, {{4}} check-in code                          |
| `booking_cancelled`    | {{1}} name, {{2}} court, {{3}} date, {{4}} time                                   |
| `no_show_recorded`     | {{1}} name, {{2}} court, {{3}} date, {{4}} time                                   |
| `membership_purchased` | {{1}} name, {{2}} plan, {{3}} start date, {{4}} end date                          |
| `membership_expiring`  | {{1}} name, {{2}} plan, {{3}} days left, {{4}} end date                           |
| `membership_frozen`    | {{1}} name, {{2}} plan, {{3}} paused from, {{4}} paused until, {{5}} new end date |
| `referral_reward`      | {{1}} name, {{2}} credit amount                                                   |
| `academy_checked_in`   | {{1}} child, {{2}} batch, {{3}} time                                              |
| `academy_absent`       | {{1}} child, {{2}} batch, {{3}} date                                              |
| `academy_pickup`       | {{1}} child, {{2}} guardian, {{3}} time                                           |
| `academy_pickup_code`  | {{1}} child, {{2}} person collecting, {{3}} one-time code                         |
| `academy_fee_due`      | {{1}} child, {{2}} batch, {{3}} amount, {{4}} due date                            |
| `academy_incident`     | {{1}} child, {{2}} date                                                           |

Academy templates go to the parent's number only (README §7.7.3).

## Suggested body text

**booking_confirmed**

- en: `Hi {{1}}, your booking at Sports Arena is confirmed: {{2}}, {{3}}, {{4}}. Show your QR or code {{5}} at the desk.`
- hi: `नमस्ते {{1}}, Sports Arena में आपकी बुकिंग पक्की है: {{2}}, {{3}}, {{4}}। डेस्क पर अपना QR या कोड {{5}} दिखाएँ।`

**booking_reminder**

- en: `Reminder: {{1}}, you play today at {{3}} on {{2}}. Check-in code {{4}}. See you soon!`
- hi: `याद दिलाना: {{1}}, आज {{3}} बजे {{2}} पर आपका खेल है। चेक-इन कोड {{4}}। जल्द मिलते हैं!`

**booking_cancelled**

- en: `Hi {{1}}, your booking for {{2}} on {{3}}, {{4}} has been cancelled. Any refund is in your Sports Arena wallet.`
- hi: `नमस्ते {{1}}, {{3}}, {{4}} को {{2}} की आपकी बुकिंग रद्द हो गई है। कोई भी रिफ़ंड आपके Sports Arena वॉलेट में है।`

**no_show_recorded**

- en: `Hi {{1}}, we missed you for {{2}} on {{3}}, {{4}}. The booking was marked as a no-show.`
- hi: `नमस्ते {{1}}, {{3}}, {{4}} को {{2}} पर आप नहीं आए। बुकिंग को नो-शो मार्क किया गया है।`

**membership_purchased**

- en: `Welcome {{1}}! Your Sports Arena {{2}} membership is active from {{3}} to {{4}}.`
- hi: `स्वागत है {{1}}! आपकी Sports Arena {{2}} सदस्यता {{3}} से {{4}} तक चालू है।`

**membership_expiring**

- en: `Hi {{1}}, your {{2}} membership ends in {{3}} day(s) on {{4}}. Renew in the app to keep member prices.`
- hi: `नमस्ते {{1}}, आपकी {{2}} सदस्यता {{3}} दिन में, {{4}} को खत्म हो रही है। सदस्य कीमतें बनाए रखने के लिए ऐप में रिन्यू करें।`

**membership_frozen**

- en: `Hi {{1}}, your {{2}} membership is paused from {{3}} to {{4}}. It now ends on {{5}}.`
- hi: `नमस्ते {{1}}, आपकी {{2}} सदस्यता {{3}} से {{4}} तक रुकी है। अब यह {{5}} को खत्म होगी।`

**referral_reward**

- en: `Hi {{1}}, {{2}} referral credit has been added to your Sports Arena wallet. Thanks for inviting a friend!`
- hi: `नमस्ते {{1}}, आपके Sports Arena वॉलेट में {{2}} रेफ़रल क्रेडिट जोड़ा गया। दोस्त को बुलाने के लिए धन्यवाद!`

**academy_checked_in**

- en: `{{1}} has checked in for {{2}} at {{3}}.`
- hi: `{{1}} का {{2}} में {{3}} बजे चेक-इन हुआ।`

**academy_absent**

- en: `{{1}} was marked absent from {{2}} on {{3}}. Please call us if this is unexpected.`
- hi: `{{1}} {{3}} को {{2}} में गैरहाज़िर रहे। अगर यह अप्रत्याशित है तो हमें फ़ोन करें।`

**academy_pickup**

- en: `{{1}} was picked up by {{2}} at {{3}}.`
- hi: `{{1}} को {{2}} {{3}} बजे ले गए।`

**academy_pickup_code**

- en: `{{2}} wants to collect {{1}} from the academy. If you agree, give them this code: {{3}}. If not, call us now.`
- hi: `{{2}} एकेडमी से {{1}} को लेना चाहते हैं। अगर आप सहमत हैं तो उन्हें यह कोड दें: {{3}}। अगर नहीं, तो अभी हमें फ़ोन करें।`

**academy_fee_due**

- en: `Academy fee for {{1}} ({{2}}): {{3}} due by {{4}}. Pay in the app or at the desk.`
- hi: `{{1}} ({{2}}) की एकेडमी फ़ीस: {{3}}, {{4}} तक देय। ऐप में या डेस्क पर भुगतान करें।`

**academy_incident**

- en: `Please call Sports Arena about {{1}} ({{2}}). Our staff will explain what happened.`
- hi: `कृपया {{1}} के बारे में Sports Arena को फ़ोन करें ({{2}})। हमारा स्टाफ़ बताएगा क्या हुआ।`
