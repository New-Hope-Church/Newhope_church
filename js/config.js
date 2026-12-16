// Web addresses of the church's Google Apps Script web apps. When a script is
// redeployed with a new address, paste it here (it ends in /exec).
var NH_CONFIG = {
  // apps-script/youth-camp-registration.gs: the Youth Camp form and the Give page forms
  formsEndpoint: 'https://script.google.com/macros/s/AKfycbyyz5Ew0HDUalPPuBDm3DIiGdeIqeQB1sBm-lcow7-eJtFc1zOEE4mjwtgjzSJRa6oY/exec',
  // apps-script/camp-photos.gs: the camp photo pages
  photosEndpoint: 'https://script.google.com/macros/s/AKfycbyXw2KyPmns20S1QEDpWlvJORPI-tdTfCtQ982cW1_OejRb41bUCqH8a_13WnnNuj6k/exec',
  // the church app's public list of churches (name, address, map point): the Connect page map.
  // If it can't be reached, js/churches.json is used instead.
  churchesEndpoint: 'https://app.newhopenepal.org/api/newhope/public/churches'
};
