// ISAPA 50 Voices – live word wall: SETTINGS
// Edit only the values between quotes or brackets. Save the file, then upload it again.

export const CONFIG = {

  // 1) Your Firebase web app settings.
  //    Firebase console → ⚙ Project settings → General → "Your apps" → SDK setup and configuration → Config.
  //    Copy the four values below from there.
  firebase: {
    apiKey: "PASTE-YOUR-apiKey-HERE",
    authDomain: "PASTE-YOUR-authDomain-HERE",
    projectId: "PASTE-YOUR-projectId-HERE",
    appId: "PASTE-YOUR-appId-HERE"
  },

  // 2) Event dates, in Amman time (UTC+3).
  //    The END date must match the date in firestore.rules (the rules are what really close the wall).
  eventStart: "2027-06-21T00:00:00+03:00",
  eventEnd:   "2027-06-26T00:00:00+03:00",   // = midnight at the end of 25 June

  // 3) Answer limits. answersPerPhone must stay 3 unless you also change firestore.rules.
  answersPerPhone: 3,
  maxWords: 3,
  maxCharacters: 40,

  // 4) Optional: words that are never accepted or shown, in lower case.
  //    Example: blockedWords: ["badword", "anotherword"],
  blockedWords: [],

  // 5) Optional: the address the QR code opens. Leave empty to use this site automatically.
  phoneUrl: ""
};
