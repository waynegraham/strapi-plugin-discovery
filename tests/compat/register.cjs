// Used only in the disposable copy of the platform. Never issue a frontend request.
module.exports = {
  register({ strapi }) {
    require('../pilot/validation').registerWorkValidation(strapi);
    require('../pilot/preview-field').registerWorkPreviewField(strapi);
    require('../pilot/identifier-field').registerIiifIdentifierField(strapi);
    require('../pilot/work-title-field').registerWorkTitleField(strapi);
    require('../pilot/work-image-field').registerWorkImageField(strapi);
    require('../pilot/authority-validation').registerAuthorityValidation(strapi);
    strapi.pilotNotifications = [];
    require('../pilot/revalidate').registerFrontendRevalidation(strapi, {
      post: (_, { uid, documentId }) => strapi.pilotNotifications.push({ uid, documentId }),
    });
  },
};
