'use strict';

/**
 * An archived student (or one whose account is gone) is never billed.
 * Shared by the monthly family engine and the recurring-plan generator so the
 * two can't disagree about who has left.
 */
const isArchivedStudent = (user) =>
  !user || user.is_active === false || user.archived === true || user.isArchived === true;

module.exports = {isArchivedStudent};
