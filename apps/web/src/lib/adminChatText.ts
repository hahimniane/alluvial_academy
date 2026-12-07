/**
 * The admin chat words Flutter translates (AppLocalizations / ARB keys), in
 * Flutter's own English and French. Everything Flutter hard-codes in English
 * ("Support Inbox", "Admin Support", "Administrators", "Direct Message",
 * "Type a message...", "Delete for me", every snackbar…) stays English inline,
 * as it is in the Flutter admin today.
 *
 * A dedicated table instead of fr.ts: several of these English strings already
 * have a different French in fr.ts ("Recent Chats", "Admin Support"), and the
 * shared table is keyed by the English text. One string is corrected: the ARB
 * French for "Block" is "Bloc" (a noun); here it is "Bloquer".
 */
const EN = {
  recent: "Recent Chats",
  contacts: "My Contacts",
  search: "Search conversations and users...",
  noConversations: "No conversations yet",
  noChats: "No chats found",
  startBrowsing: "Start a conversation by browsing all users",
  tryDifferent: "Try a different search term",
  loading: "Loading Messages",
  wentWrong: "Something Went Wrong",
  createGroup: "Create Group",
  online: "Online",
  errorLoading: "Error loading messages",
  startConversation: "Start The Conversation",
  photo: "Photo",
  camera: "Camera",
  document: "Document",
  location: "Location",
  cancel: "Cancel",
  deletedForYou: "Message deleted for you",
  clearChat: "Clear Chat",
  clearChatConfirm: "Are you sure you want to clear this chat? This action cannot be undone.",
  clear: "Clear",
  blockUser: "Block User",
  block: "Block",
  groupInfo: "Group Info",
  addMembers: "Add Members",
  groupInformation: "Group Information",
  close: "Close",
  roleAdmin: "Administrator",
  roleTeacher: "Teacher",
  roleStudent: "Student",
  roleParent: "Parent",
  errorLoadingUsers: "Error Loading Users",
  noUsersToAdd: "No Users Available To Add",
  failedToAddMembers: "Failed To Add Members",
  updateGroupFailed: "Failed to update group",
  removeMemberFailed: "Failed to remove member",
  forwardFailed: "Failed to forward message",
  react: "React",
  reply: "Reply",
  copy: "Copy",
  forward: "Forward",
  delete: "Delete",
  copied: "Message copied to clipboard",
  groupCreateTitle: "Create Group",
  groupAddMembersSubtitle: "Add members and create a group chat",
  groupCreate: "Create",
  groupSetNameDesc: "Set a name and description for your group",
  groupName: "Group Name *",
  groupEnterName: "Enter group name",
  groupDescription: "Description (Optional)",
  groupEnterDesc: "Enter group description",
  groupSelectMembers: "Select users to add to the group",
  searchUsers: "Search users...",
  createdBy: "Created By",
  unknownUser: "Unknown User",
  admin: "Admin",
  relationshipOnly: "You can only message users you have a teaching relationship with",
} as const;

export type AdminChatText = { [K in keyof typeof EN]: string };

const FR: AdminChatText = {
  recent: "Récents",
  contacts: "Contacts",
  search: "Rechercher des conversations et utilisateurs...",
  noConversations: "Aucune conversation",
  noChats: "Aucune conversation trouvée",
  startBrowsing: "Commencez une conversation en parcourant tous les utilisateurs",
  tryDifferent: "Essayez un autre terme de recherche",
  loading: "Chargement des messages",
  wentWrong: "Quelque chose ne va pas",
  createGroup: "Créer un groupe",
  online: "En ligne",
  errorLoading: "Erreur lors du chargement des messages",
  startConversation: "Début de la conversation",
  photo: "Photo",
  camera: "Appareil photo",
  document: "Document",
  location: "Position",
  cancel: "Annuler",
  deletedForYou: "Message supprimé pour toi",
  clearChat: "Effacer la conversation",
  clearChatConfirm: "Êtes-vous sûr de vouloir effacer cette conversation ? Cette action est irréversible.",
  clear: "Effacer",
  blockUser: "Bloquer l'utilisateur",
  block: "Bloquer",
  groupInfo: "Informations sur le groupe",
  addMembers: "Ajouter des membres",
  groupInformation: "Informations du groupe",
  close: "Fermer",
  roleAdmin: "Administrateur",
  roleTeacher: "Professeur",
  roleStudent: "Étudiant",
  roleParent: "Parent",
  errorLoadingUsers: "Erreur lors du chargement des utilisateurs",
  noUsersToAdd: "Aucun utilisateur disponible à ajouter",
  failedToAddMembers: "Échec de l'ajout de membres",
  updateGroupFailed: "Impossible de modifier le groupe",
  removeMemberFailed: "Impossible de retirer le membre",
  forwardFailed: "Impossible de transférer le message",
  react: "Réagir",
  reply: "Répondre",
  copy: "Copier",
  forward: "Transférer",
  delete: "Supprimer",
  copied: "Message copié dans le presse-papiers",
  groupCreateTitle: "Créer un groupe",
  groupAddMembersSubtitle: "Ajouter des membres et créer une conversation de groupe",
  groupCreate: "Créer",
  groupSetNameDesc: "Définissez un nom et une description pour votre groupe",
  groupName: "Nom du groupe *",
  groupEnterName: "Entrez le nom du groupe",
  groupDescription: "Description (Optionnel)",
  groupEnterDesc: "Entrez la description du groupe",
  groupSelectMembers: "Sélectionnez les utilisateurs à ajouter au groupe",
  searchUsers: "Rechercher des utilisateurs...",
  createdBy: "Créé par",
  unknownUser: "Utilisateur inconnu",
  admin: "Administrateur",
  relationshipOnly: "Vous ne pouvez envoyer des messages qu'aux utilisateurs avec lesquels vous avez une relation d'enseignement",
};

export function adminChatText(fr: boolean): AdminChatText {
  return fr ? FR : EN;
}

/** ChatScreen `_getRoleDisplayName` (translated) — the status line under a name. */
export function translatedRole(role: string, text: AdminChatText) {
  switch (role.toLowerCase()) {
    case "admin":
      return text.roleAdmin;
    case "teacher":
      return text.roleTeacher;
    case "student":
      return text.roleStudent;
    case "parent":
      return text.roleParent;
    default:
      return role;
  }
}
