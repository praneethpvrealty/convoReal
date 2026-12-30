export async function deleteTestLogin(admin, userId) {
  const { error: accountError } = await admin
    .from('accounts')
    .delete()
    .eq('owner_user_id', userId);
  if (accountError) {
    throw new Error(
      `Could not delete the workspace of test login ${userId}: ${accountError.message}`
    );
  }

  const { error: loginError } = await admin.auth.admin.deleteUser(userId);
  if (loginError) {
    throw new Error(
      `Could not delete test login ${userId}: ${loginError.message}`
    );
  }
}
