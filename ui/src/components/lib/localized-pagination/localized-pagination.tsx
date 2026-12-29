import { useTranslation } from 'react-i18next'
import { Pagination } from '@vkontakte/vkui'

import type { PaginationProps } from '@vkontakte/vkui'

type LocalizedPaginationProps = Pick<
  PaginationProps,
  'currentPage' | 'totalPages' | 'siblingCount' | 'boundaryCount' | 'navigationButtonsStyle' | 'disabled' | 'onChange'
>

/* VKUI's Pagination has Russian captions by default: give it the app's language */
export const LocalizedPagination = ({
  currentPage,
  totalPages,
  siblingCount,
  boundaryCount,
  navigationButtonsStyle,
  disabled,
  onChange,
}: LocalizedPaginationProps) => {
  const { t } = useTranslation()

  return (
    <Pagination
      boundaryCount={boundaryCount}
      currentPage={currentPage}
      disabled={disabled}
      getPageLabel={(isCurrent) => (isCurrent ? t('Current page') : t('Page'))}
      navigationButtonsStyle={navigationButtonsStyle}
      navigationLabel={t('Pages')}
      nextButtonCaption={t('Next')}
      nextButtonLabel={t('Go to the next page')}
      prevButtonCaption={t('Previous')}
      prevButtonLabel={t('Go to the previous page')}
      siblingCount={siblingCount}
      totalPages={totalPages}
      onChange={onChange}
    />
  )
}
