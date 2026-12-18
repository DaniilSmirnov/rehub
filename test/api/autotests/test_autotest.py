import asyncio
import json
import random

import pytest
from pytest_check import equal, is_, is_not_none, is_none

from devicehub_client.api.autotests import capture_devices, free_devices
from devicehub_client.types import UNSET


def raise_multiple(errors):
    if not errors:  # list emptied, recursion ends
        return
    try:
        raise errors.pop()  # pop removes list entries
    finally:
        raise_multiple(errors)  # recursion


pytest_plugins = ('pytest_asyncio',)

@pytest.mark.smoke
class TestAutotestsMethods:
    @pytest.mark.asyncio
    @pytest.mark.xfail
    async def test_get_groups(self, api_client):
        async def load_work(worker_number: int):
            for test_num in range(7):
                test_name = f"test_worker_{worker_number}.{test_num}"
                print(f"Starting {test_name}")
                group_id = None
                try:
                    devices = await capture_devices.asyncio_detailed(
                        client=api_client, amount=2, run=test_name, timeout=1200
                    )
                    # Register the group for cleanup before asserting the response.
                    if devices.parsed and devices.parsed.group:
                        group_id = devices.parsed.group.id
                    assert devices.status_code in range(200, 300), devices.content
                    assert devices.parsed
                    assert devices.parsed.group
                    await asyncio.sleep(random.uniform(0.2, 0.5))
                finally:
                    if group_id is not None:
                        freed = await free_devices.asyncio_detailed(client=api_client, group=group_id)
                        assert freed.status_code in range(200, 300), freed.content

        # Wait for both workers and their finally blocks even when one fails.
        # Cancelling shielded workers used to leave bookings behind after xfail,
        # changing the devices seen by every later API test.
        results = await asyncio.gather(load_work(0), load_work(1), return_exceptions=True)
        raise_multiple([result for result in results if isinstance(result, BaseException)])


    def test_create_connect_delete_autotest_group(self, api_client, random_str):
        # Create autotests group
        devices_amount = 2
        device_abi = 'armeabi-v7a'
        autotests_group_name = f'Test-run-{random_str()}'
        response = capture_devices.sync_detailed(
            client=api_client,
            timeout=600,
            amount=devices_amount,
            need_amount=True,
            abi=device_abi,
            run=autotests_group_name,
            sdk=UNSET, model=UNSET,
            type=UNSET,
            version=UNSET
        )
        equal(response.status_code, 200, json.loads(response.content))
        is_not_none(response.parsed)
        is_(response.parsed.success, True)
        equal(response.parsed.description, 'Added (group devices)')
        is_not_none(response.parsed.group)
        group_dict = response.parsed.group.to_dict()
        equal(len(group_dict['devices']), devices_amount)
        autotests_group_id = group_dict['id']

        for device in group_dict['devices']:
            is_(device['present'], True)
            is_none(device['owner'])
            equal(device['status'], 3)
            is_(device['ready'], True)
            is_(device['remoteConnect'], False)
            is_not_none(device['group'])
            equal(device['group']['id'], autotests_group_id)
            equal(device['group']['name'], autotests_group_name)
            equal(device['abi'], device_abi)

        # remove autotests group
        response = free_devices.sync_detailed(client=api_client, group=autotests_group_id)
        equal(response.status_code, 200)
        is_(response.parsed.success, True)
        equal(response.parsed.description, 'Deleted (groups)')

    @pytest.mark.focus
    @pytest.mark.parametrize("validation", [
        {'timeout': 59, 'success': False, 'message': 'must be >= 60', 'path':'timeout'},
        {'timeout': 10801, 'success': False, 'message': 'must be <= 10800', 'path':'timeout'},
        {'timeout': UNSET, 'success': False, 'message': 'must have required property \'timeout\'', 'path': 'timeout'},
        {'timeout': 300, 'success': True},
        {'amount': 0, 'success': False, 'message': 'must be >= 1', 'path': 'amount'},
        {'amount': 1, 'success': True},
    ], ids=[
        'minimum timeout validation',
        'maximum timeout validation',
        'absent timeout validation',
        'positive timeout validation',
        'minimum amount validation',
        'positive amount validation',
    ])
    def test_create_autotest_group_validation(self, api_client, random_str, validation, failure_response_check,
                                              successful_response_check):
        # Create autotests group
        timeout = validation['timeout'] if 'timeout' in validation else 600
        amount = validation['amount'] if 'amount' in validation else 2
        response = capture_devices.sync_detailed(
            client=api_client,
            timeout=timeout,
            amount=amount,
            need_amount=True,
            abi='armeabi-v7a',
            run=f'Test-run-{random_str()}',
            sdk=UNSET, model=UNSET,
            type=UNSET,
            version=UNSET
        )
        if validation['success']:
            successful_response_check(response, description='Added (group devices)')
            # remove autotests group
            group_dict = response.parsed.group.to_dict()
            autotests_group_id = group_dict['id']
            response = free_devices.sync_detailed(client=api_client, group=autotests_group_id)
            successful_response_check(response, description='Deleted (groups)')
        else:
            response_content = failure_response_check(response, 400)
            equal(len(response_content), 1)
            validation_content = response_content[0]
            equal(validation_content['path'], validation['path'])
            equal(validation_content['message'], validation['message'])


