export interface LicenseRepository {
  features(): Promise<{ sync: boolean; teamProfiles: boolean }>;
}
export const community: LicenseRepository = {
  async features() {
    return { sync: false, teamProfiles: false };
  },
};
