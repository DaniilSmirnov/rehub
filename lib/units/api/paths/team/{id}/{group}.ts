// teams

import { Response } from 'express';
import { removeGroupFromTeam } from '../../../controllers/teams.js';

export function del(req: import("../../../types.js").ApiRequest, res: Response) {
    return removeGroupFromTeam(req, res)
}


