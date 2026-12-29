import { useState } from 'react'
import { useInjection } from 'inversify-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@vkontakte/vkui'
import { Icon20WrenchOutline } from '@vkontakte/icons'

import { WarningModal } from '@/components/ui/modals'
import { ContentCard } from '@/components/lib/content-card'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import styles from './maintenance-control.module.css'

export const MaintenanceControl = ({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false)

  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)

  return (
    <ContentCard before={<Icon20WrenchOutline />} className={className} title={t('Maintenance')}>
      {/* A destructive action is a quiet row with its consequence spelled out, not a big red bar */}
      <div className={styles.row}>
        <span className={styles.description}>{t('The device will be unavailable for a moment')}</span>
        <Button appearance='negative' mode='secondary' size='m' onClick={() => setIsConfirmationOpen(true)}>
          {t('Restart Device')}
        </Button>
        <WarningModal
          description={`${t('Are you sure you want to reboot this device?')} ${t('The device will be unavailable for a moment')}`}
          isOpen={isConfirmationOpen}
          title={t('Warning')}
          onClose={() => setIsConfirmationOpen(false)}
          onOk={async () => {
            const rebootResult = await deviceControlStore.reboot()
            const { data } = await rebootResult.donePromise

            console.info(data)
          }}
        />
      </div>
    </ContentCard>
  )
}
