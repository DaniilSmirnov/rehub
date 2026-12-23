// teams

import { Response } from 'express';
import { removeUserFromTeam } from '../../../controllers/teams.js';

export function del(req: import("../../../types.js").ApiRequest, res: Response) {
    return removeUserFromTeam(req, res)
}


