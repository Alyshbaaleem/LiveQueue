/**
 * Upserts a staff/user record into the staff list without duplicating by id.
 */
export function upsertStaffMember(staffList, member) {
  if (!member || !member.id) {
    return staffList;
  }

  const index = staffList.findIndex((item) => item.id === member.id);
  if (index === -1) {
    return [...staffList, member];
  }

  const next = [...staffList];
  next[index] = {
    ...staffList[index],
    ...member,
  };
  return next;
}

/**
 * Returns false for the current user or any owner account (cannot deactivate self/owner).
 */
export function canDeactivateStaffMember(member, currentUserId) {
  if (!member) {
    return false;
  }
  if (member.id === currentUserId) {
    return false;
  }
  if (member.role === 'owner') {
    return false;
  }
  return true;
}
