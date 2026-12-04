import type { Locale } from '@arena/shared';

export const LEGAL_DOCS = ['terms', 'privacy', 'refund'] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];

export type LegalText = {
  title: string;
  sections: { heading: string; body: string[] }[];
};

export const LEGAL_UPDATED = '2026-10-27';

// DRAFT for the owner's lawyer to review (README §18). Keep en and hi in step.
const en: Record<LegalDoc, LegalText> = {
  terms: {
    title: 'Terms of use',
    sections: [
      {
        heading: 'About us',
        body: [
          'Sports Arena, Chhindwara, Madhya Pradesh ("we") runs the courts, facilities, website and app. By creating an account or booking you agree to these terms.',
        ],
      },
      {
        heading: 'Accounts',
        body: [
          'You sign in with your mobile number and a one-time code. Keep your phone secure; bookings made from your account are your responsibility.',
          'Give your real name. We may restrict accounts that misuse the service.',
        ],
      },
      {
        heading: 'Bookings and payment',
        body: [
          'A slot is held for {holdMinutes} minutes while you pay. It is confirmed only when the payment is received.',
          'Prices are shown before you pay and are charged in Indian rupees. Members and coupons may get a lower price as shown at checkout.',
          'Show your QR code or check-in code at the desk. One booking covers one court or table for the booked time.',
        ],
      },
      {
        heading: 'No-shows',
        body: [
          'If you do not check in, the booking is marked as a no-show and the payment is not refunded. After {noShowThreshold} no-shows in {noShowWindowDays} days, online booking may be paused for {noShowRestrictDays} days.',
        ],
      },
      {
        heading: 'On the premises',
        body: [
          'Wear non-marking sports shoes on courts. Follow staff instructions and posted safety rules. You play at your own risk; tell staff about any injury straight away.',
          'Children must be supervised by an adult unless they are in an academy batch.',
        ],
      },
      {
        heading: 'Memberships, wallet and offers',
        body: [
          'Membership benefits, validity and pause rules are shown on the plan before you buy. Wallet credit can be used only for Sports Arena services and cannot be withdrawn as cash.',
          'Coupons and referral credits follow the rules shown with each offer and may be withdrawn for misuse.',
        ],
      },
      {
        heading: 'Changes and contact',
        body: [
          'We may update these terms; the date below shows the latest version. Questions: see the Contact page.',
        ],
      },
    ],
  },
  privacy: {
    title: 'Privacy policy',
    sections: [
      {
        heading: 'What we collect',
        body: [
          'Your mobile number, name and (optionally) email; your bookings, payments, wallet and membership history; check-in times. For the academy: your child’s name, date of birth, school, emergency contact, medical notes you choose to give, and attendance.',
          'Card and UPI details are handled by Razorpay; we never see or store them.',
        ],
      },
      {
        heading: 'Why we use it',
        body: [
          'To run your bookings, take payments, check you in, send booking and safety messages on WhatsApp or SMS, prevent misuse, and keep the accounts that the law requires. We do not sell your data or use it for third-party advertising.',
        ],
      },
      {
        heading: 'Who can see it',
        body: [
          'Our staff see what they need to run the venue. Children’s details are visible only to the parent, the child’s assigned coach and administrators. Service providers we use: Supabase (database and sign-in), Razorpay (payments) and Meta WhatsApp / SMS providers (messages), each bound by their own terms.',
        ],
      },
      {
        heading: 'Your choices and rights',
        body: [
          'You can correct your name in your account, and delete your account from the account page. On deletion we remove your name, phone and email; payment records are kept, unlinked from you, for as long as tax law requires.',
          'We follow the principles of India’s Digital Personal Data Protection Act, 2023. To raise a concern, contact us using the details on the Contact page.',
        ],
      },
      {
        heading: 'Security',
        body: [
          'Data is stored with access controls so each person sees only their own records. Staff actions on prices and settings are logged.',
        ],
      },
    ],
  },
  refund: {
    title: 'Cancellation and refund policy',
    sections: [
      {
        heading: 'Cancelling a booking',
        body: [
          'Cancel at least {cancelHours} hours before the start time and the full amount goes back to your Sports Arena wallet straight away.',
          'Cancellations within {cancelHours} hours of the start, and no-shows, are not refunded.',
          'In special cases (for example, a medical emergency) the manager may approve a refund to your original payment method.',
        ],
      },
      {
        heading: 'If we cancel',
        body: [
          'If we have to close a court (maintenance, power cut, events) or a pool session, you get a full refund to your wallet and a message.',
          'If two payments reach us for the same slot, the later one is refunded to the wallet automatically.',
        ],
      },
      {
        heading: 'Memberships and academy fees',
        body: [
          'Memberships can be paused as described on the plan but are not refundable once started. Academy fees are monthly and not refundable for missed sessions.',
        ],
      },
      {
        heading: 'Wallet',
        body: [
          'Wallet credit does not expire and can pay for any booking, membership or academy fee. It cannot be withdrawn as cash.',
        ],
      },
    ],
  },
};

const hi: Record<LegalDoc, LegalText> = {
  terms: {
    title: 'उपयोग की शर्तें',
    sections: [
      {
        heading: 'हमारे बारे में',
        body: [
          'Sports Arena, छिंदवाड़ा, मध्य प्रदेश ("हम") कोर्ट, सुविधाएँ, वेबसाइट और ऐप चलाता है। खाता बनाकर या बुकिंग करके आप इन शर्तों से सहमत होते हैं।',
        ],
      },
      {
        heading: 'खाता',
        body: [
          'आप मोबाइल नंबर और एक बार के कोड से लॉग इन करते हैं। अपना फ़ोन सुरक्षित रखें; आपके खाते से हुई बुकिंग आपकी ज़िम्मेदारी है।',
          'अपना असली नाम दें। सेवा का गलत इस्तेमाल करने वाले खाते सीमित किए जा सकते हैं।',
        ],
      },
      {
        heading: 'बुकिंग और भुगतान',
        body: [
          'भुगतान के दौरान स्लॉट {holdMinutes} मिनट के लिए रोका जाता है। भुगतान मिलने पर ही बुकिंग पक्की होती है।',
          'कीमत भुगतान से पहले दिखाई जाती है और भारतीय रुपये में ली जाती है। सदस्यों और कूपन पर चेकआउट में दिखाई गई कम कीमत लग सकती है।',
          'डेस्क पर अपना QR या चेक-इन कोड दिखाएँ। एक बुकिंग में बुक किए गए समय के लिए एक कोर्ट या टेबल मिलती है।',
        ],
      },
      {
        heading: 'नहीं आने पर',
        body: [
          'चेक-इन न करने पर बुकिंग नो-शो मानी जाती है और पैसा वापस नहीं होता। {noShowWindowDays} दिन में {noShowThreshold} नो-शो होने पर ऑनलाइन बुकिंग {noShowRestrictDays} दिन के लिए रोकी जा सकती है।',
        ],
      },
      {
        heading: 'परिसर में',
        body: [
          'कोर्ट पर नॉन-मार्किंग स्पोर्ट्स जूते पहनें। स्टाफ़ के निर्देश और सुरक्षा नियम मानें। आप अपने जोखिम पर खेलते हैं; चोट लगने पर तुरंत स्टाफ़ को बताएँ।',
          'बच्चों के साथ कोई बड़ा होना चाहिए, जब तक वे एकेडमी बैच में न हों।',
        ],
      },
      {
        heading: 'सदस्यता, वॉलेट और ऑफ़र',
        body: [
          'सदस्यता के लाभ, वैधता और रोकने के नियम खरीदने से पहले प्लान पर दिखते हैं। वॉलेट क्रेडिट सिर्फ़ Sports Arena सेवाओं के लिए है, नकद नहीं निकाला जा सकता।',
          'कूपन और रेफ़रल क्रेडिट हर ऑफ़र के नियमों के अनुसार हैं और गलत इस्तेमाल पर वापस लिए जा सकते हैं।',
        ],
      },
      {
        heading: 'बदलाव और संपर्क',
        body: [
          'हम ये शर्तें बदल सकते हैं; नीचे की तारीख़ नवीनतम संस्करण बताती है। सवाल: संपर्क पेज देखें।',
        ],
      },
    ],
  },
  privacy: {
    title: 'गोपनीयता नीति',
    sections: [
      {
        heading: 'हम क्या लेते हैं',
        body: [
          'आपका मोबाइल नंबर, नाम और (चाहें तो) ईमेल; बुकिंग, भुगतान, वॉलेट और सदस्यता का इतिहास; चेक-इन का समय। एकेडमी के लिए: बच्चे का नाम, जन्मतिथि, स्कूल, आपातकालीन संपर्क, आपके द्वारा दी गई मेडिकल जानकारी और हाज़िरी।',
          'कार्ड और UPI की जानकारी Razorpay संभालता है; हम उसे न देखते हैं न रखते हैं।',
        ],
      },
      {
        heading: 'हम इसका उपयोग क्यों करते हैं',
        body: [
          'बुकिंग चलाने, भुगतान लेने, चेक-इन करने, WhatsApp या SMS पर बुकिंग और सुरक्षा संदेश भेजने, गलत इस्तेमाल रोकने और कानून के अनुसार हिसाब रखने के लिए। हम आपका डेटा बेचते नहीं हैं और बाहरी विज्ञापनों के लिए इस्तेमाल नहीं करते।',
        ],
      },
      {
        heading: 'इसे कौन देख सकता है',
        body: [
          'हमारा स्टाफ़ वेन्यू चलाने के लिए ज़रूरी जानकारी देखता है। बच्चों की जानकारी सिर्फ़ माता-पिता, बच्चे के कोच और एडमिन देख सकते हैं। हमारे सेवा प्रदाता: Supabase (डेटाबेस और लॉग इन), Razorpay (भुगतान) और Meta WhatsApp / SMS प्रदाता (संदेश), जो अपनी शर्तों से बंधे हैं।',
        ],
      },
      {
        heading: 'आपके विकल्प और अधिकार',
        body: [
          'आप खाते में अपना नाम सुधार सकते हैं और खाता पेज से अपना खाता हटा सकते हैं। हटाने पर आपका नाम, फ़ोन और ईमेल हटा दिए जाते हैं; भुगतान रिकॉर्ड टैक्स कानून के अनुसार, आपसे अलग करके, रखे जाते हैं।',
          'हम भारत के डिजिटल व्यक्तिगत डेटा संरक्षण अधिनियम, 2023 के सिद्धांतों का पालन करते हैं। शिकायत के लिए संपर्क पेज पर दी गई जानकारी से हमसे संपर्क करें।',
        ],
      },
      {
        heading: 'सुरक्षा',
        body: [
          'डेटा पहुँच नियंत्रण के साथ रखा जाता है ताकि हर व्यक्ति सिर्फ़ अपना रिकॉर्ड देखे। कीमतों और सेटिंग्स में स्टाफ़ के बदलाव लॉग होते हैं।',
        ],
      },
    ],
  },
  refund: {
    title: 'रद्द करने और रिफ़ंड की नीति',
    sections: [
      {
        heading: 'बुकिंग रद्द करना',
        body: [
          'शुरू होने से कम से कम {cancelHours} घंटे पहले रद्द करें, पूरी रकम तुरंत आपके Sports Arena वॉलेट में आ जाएगी।',
          'शुरू होने से {cancelHours} घंटे के अंदर रद्द करने और नो-शो पर रिफ़ंड नहीं मिलता।',
          'खास मामलों में (जैसे मेडिकल इमरजेंसी) मैनेजर मूल भुगतान तरीके में रिफ़ंड मंज़ूर कर सकते हैं।',
        ],
      },
      {
        heading: 'अगर हम रद्द करें',
        body: [
          'अगर हमें कोर्ट (मरम्मत, बिजली, इवेंट) या पूल सेशन बंद करना पड़े, तो पूरा रिफ़ंड वॉलेट में और संदेश मिलेगा।',
          'अगर एक ही स्लॉट के लिए दो भुगतान आएँ, तो बाद वाला अपने-आप वॉलेट में लौटा दिया जाता है।',
        ],
      },
      {
        heading: 'सदस्यता और एकेडमी फ़ीस',
        body: [
          'सदस्यता प्लान में बताए अनुसार रोकी जा सकती है, पर शुरू होने के बाद रिफ़ंड नहीं होता। एकेडमी फ़ीस मासिक है और छूटे सेशन का रिफ़ंड नहीं होता।',
        ],
      },
      {
        heading: 'वॉलेट',
        body: [
          'वॉलेट क्रेडिट खत्म नहीं होता और किसी भी बुकिंग, सदस्यता या एकेडमी फ़ीस में इस्तेमाल हो सकता है। इसे नकद नहीं निकाला जा सकता।',
        ],
      },
    ],
  },
};

const TEXTS: Record<Locale, Record<LegalDoc, LegalText>> = { en, hi };

export function isLegalDoc(value: string): value is LegalDoc {
  return (LEGAL_DOCS as readonly string[]).includes(value);
}

export function legalText(locale: Locale, doc: LegalDoc): LegalText {
  return TEXTS[locale][doc];
}
