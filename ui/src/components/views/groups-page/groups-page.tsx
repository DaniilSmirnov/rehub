import { Navigate } from 'react-router'

import { getSettingsGroupsRoute } from '@/constants/route-paths'

// Groups are managed in the settings: an old link to /groups lands there
export const GroupsPage = () => <Navigate to={getSettingsGroupsRoute()} replace />
