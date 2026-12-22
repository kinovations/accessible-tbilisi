/**
 * Creates the "Accessible Tbilisi — Report a place" Google Form and its responses Sheet.
 * Kept here so the form can be rebuilt the same way. Run once at https://script.google.com
 * (New project > paste this > Run "createVolunteerForm" > approve access to Forms and Sheets).
 *
 * The answer wording matters: tools/import_responses.py recognises the English part of each
 * question title and answer, so keep the "ქართული / English" format if you edit the form.
 */
function createVolunteerForm() {
  const form = FormApp.create("ხელმისაწვდომი თბილისი — ადგილის დამატება / Accessible Tbilisi — Report a place");
  form.setDescription([
    "შეამოწმეთ ადგილი თავად და შეავსეთ ფორმა. შესვლა არ არის საჭირო. ყოველ პასუხს გადავხედავთ რუკაზე დამატებამდე.",
    "Check the place yourself, then fill in this form. No sign-in needed. Every report is reviewed before it appears on the map.",
    "",
    "ზომები სანტიმეტრებში. თუ რამე არ შეგიმოწმებიათ — აირჩიეთ „არ შემიმოწმებია“. იხ. „მოხალისის სახელმძღვანელო“ საიტზე.",
    "Measurements in cm. If you didn't check something, choose “Not checked”. See the “Volunteer checklist” on the website.",
  ].join("\n"));
  form.setCollectEmail(false);
  form.setLimitOneResponsePerUser(false); // otherwise people would have to sign in
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(true);
  form.setProgressBar(false);
  try { form.setRequireLogin(false); } catch (e) { /* only exists for Workspace accounts */ }
  form.setConfirmationMessage(
    "მადლობა! თქვენს ანგარიშს გადავხედავთ და რუკაზე დავამატებთ.\n" +
    "Thank you! We'll review your report and add it to the map.");

  const YNN = ["კი / Yes", "არა / No", "არ შემიმოწმებია / Not checked"];
  const cm = (lo, hi) => FormApp.createTextValidation()
    .setHelpText("რიცხვი " + lo + "–" + hi + " / A number from " + lo + " to " + hi)
    .requireNumberBetween(lo, hi).build();

  form.addTextItem().setTitle("ადგილის სახელი / Place name").setRequired(true);
  form.addTextItem()
    .setTitle("ადგილის კოდი (ივსება ავტომატურად — არ შეცვალოთ) / Place reference (filled in automatically — leave as is)")
    .setHelpText("ცარიელია, თუ ადგილი რუკაზე ჯერ არ არის. / Empty if the place isn't on the map yet.");
  form.addMultipleChoiceItem().setTitle("კატეგორია / Category").setRequired(true).setChoiceValues([
    "მეტრო / Metro",
    "კაფე ან რესტორანი / Café or restaurant",
    "სასწავლებელი / School or university",
    "სახელმწიფო დაწესებულება / Government office",
    "ჯანდაცვა / Health care (hospital, clinic, pharmacy)",
    "მაღაზია / Shop",
    "პარკი / Park",
    "სხვა / Other",
  ]);
  form.addTextItem()
    .setTitle("მდებარეობა — Google Maps-ის ბმული ან მისამართი / Location — Google Maps link or address")
    .setHelpText("საუკეთესოა Google Maps-ის ბმული: დააჭირეთ ადგილს რუკაზე > გაზიარება > ბმულის კოპირება. / Best: a Google Maps link (tap the place > Share > Copy link).")
    .setRequired(true);
  form.addMultipleChoiceItem().setTitle("შესასვლელის ტიპი / Entrance type").setRequired(true).setChoiceValues([
    "საფეხურის გარეშე (1,3 სმ-მდე) / Step-free (no step over 1.3 cm)",
    "პანდუსი / Ramp",
    "საფეხურები, პანდუსის გარეშე / Steps, no ramp",
  ]);
  form.addTextItem().setTitle("საფეხურის სიმაღლე, სმ / Step height (cm)")
    .setHelpText("ყველაზე მაღალი საფეხური ან ზღურბლი; 0, თუ არ არის. / The highest step or threshold; 0 if none.")
    .setValidation(cm(0, 100));
  form.addTextItem().setTitle("კარის სიგანე, სმ / Door width (cm)")
    .setHelpText("თავისუფალი ღიობი, კარი ბოლომდე ღია. / Clear opening with the door fully open.")
    .setValidation(cm(30, 400));
  form.addMultipleChoiceItem().setTitle("ლიფტი / Elevator").setRequired(true).setChoiceValues(YNN);
  form.addMultipleChoiceItem().setTitle("ხელმისაწვდომი საპირფარეშო / Accessible toilet").setRequired(true).setChoiceValues(YNN);
  form.addDateItem().setTitle("თარიღი, როცა შეამოწმეთ / Date you checked").setRequired(true);
  form.addParagraphTextItem().setTitle("შენიშვნები / Notes")
    .setHelpText("მაგ.: პანდუსის დახრილობა, გვერდითი შესასვლელი, ლიფტის ზომა, რა არ გადის. / E.g. ramp slope, side entrance, elevator size, what fails.");
  form.addParagraphTextItem()
    .setTitle("ფოტოების ბმულები (Google Drive / Dropbox) / Photo links (Google Drive / Dropbox)")
    .setHelpText("3 ფოტო: შესასვლელი, ინტერიერი, საპირფარეშო — სახეების გარეშე. გააზიარეთ „ყველა, ვისაც ბმული აქვს“. თითო ბმული ცალკე ხაზზე. / 3 photos: entrance, interior, toilet — no faces. Share as “anyone with the link”, one link per line.");
  form.addTextItem().setTitle("თქვენი სახელი, რომლითაც მოგიხსენიებთ / Your name to credit")
    .setHelpText("გამოქვეყნდება რუკაზე. / Shown on the map.").setRequired(true);
  form.addTextItem()
    .setTitle("კონტაქტი (არასავალდებულო, არ გამოქვეყნდება) / Contact (optional, private — never published)")
    .setHelpText("თუ კითხვა გაგვიჩნდება. / In case we have a question.");
  form.addCheckboxItem().setTitle("თანხმობა / Consent").setRequired(true).setChoiceValues([
    "ეს ადგილი თავად შევამოწმე და ვეთანხმები, რომ ეს ინფორმაცია და ჩემი ფოტოები გამოქვეყნდეს CC BY-SA 4.0 ლიცენზიით. / " +
    "I checked this place myself and agree this information and my photos may be published under CC BY-SA 4.0.",
  ]);

  const sheet = SpreadsheetApp.create("ხელმისაწვდომი თბილისი — პასუხები / Accessible Tbilisi — Responses");
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());

  // Pre-filled link: the website swaps these three placeholder answers for the real place.
  const items = form.getItems();
  const byStart = (s) => items.find((it) => it.getTitle().indexOf(s) === 0).asTextItem();
  const pre = form.createResponse()
    .withItemResponse(byStart("ადგილის სახელი").createResponse("PLACE_NAME"))
    .withItemResponse(byStart("ადგილის კოდი").createResponse("PLACE_REF"))
    .withItemResponse(byStart("მდებარეობა").createResponse("PLACE_LOCATION"))
    .toPrefilledUrl();

  Logger.log("Edit form: " + form.getEditUrl());
  Logger.log("Responses sheet: " + sheet.getUrl());
  Logger.log("PREFILLED: " + pre);
}
