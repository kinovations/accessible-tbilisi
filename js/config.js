/*
 * Site settings you are expected to edit.
 */
window.AT_CONFIG = {
  /*
   * The volunteer form (Google Forms) as a "pre-filled link" whose three pre-filled answers are the
   * placeholders PLACE_NAME, PLACE_REF and PLACE_LOCATION, e.g.
   *   https://docs.google.com/forms/d/e/…/viewform?usp=pp_url&entry.111=PLACE_NAME&entry.222=PLACE_REF&entry.333=PLACE_LOCATION
   * "Report a change" in a place panel puts that place's details in; the header's "Report a place"
   * button and the About page open the form empty. Leave "" to hide all report buttons.
   */
  reportFormUrl: "https://docs.google.com/forms/d/e/1FAIpQLSfoqNDqwnzv-_Q1ec0a0lCVrxrDpH0_gk4eI5OMxQ7FTa_PKg/viewform?usp=pp_url&entry.1225300096=PLACE_NAME&entry.1143769552=PLACE_REF&entry.1207297080=PLACE_LOCATION",

  /* GoatCounter site code (e.g. "accessibletbilisi"). Empty = no stats script at all. */
  goatcounterCode: "accessibletbilisi",

  /* How long OpenStreetMap results are kept in the browser before asking Overpass again. */
  osmCacheHours: 24
};
